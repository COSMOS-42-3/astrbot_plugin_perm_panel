"""指令权限面板：在 AstrBot WebUI 中查看插件/指令并设置权限。

视图位于 ``views/permissions/index.html``，通过 AstrBot 的插件视图桥接
(``window.AstrBotPluginView`` / ``window.AstrBotPluginPage``) 调用这里注册的三个接口。
"""

from __future__ import annotations

from quart import jsonify, request

from astrbot.api import logger
from astrbot.api.star import Context, Star, register
from astrbot.core.star.command_management import (
    list_commands,
    update_command_permission,
)
from astrbot.core.star.filter.permission import COMMAND_PERMISSION_TYPES
from astrbot.core.star.star import star_map

PLUGIN_ID = "astrbot_plugin_perm_panel"

# 前端传 everyone，核心接口只接受 member；两者行为等价（成员含管理员）。
_PERMISSION_ALIASES = {name: name for name in COMMAND_PERMISSION_TYPES}
_PERMISSION_ALIASES["everyone"] = "member"


def _flatten_commands(items) -> list[dict]:
    result: list[dict] = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        result.append(item)
        result.extend(_flatten_commands(item.get("sub_commands") or []))
    return result


def _public_command(item: dict) -> dict:
    plugin = item.get("plugin") or ""
    display = item.get("plugin_display_name") or plugin
    if plugin == "builtin_commands":
        display = "内置指令"
    return {
        "handler_full_name": item.get("handler_full_name") or "",
        "plugin": plugin,
        "plugin_display_name": display,
        "command": item.get("effective_command")
        or item.get("current_fragment")
        or item.get("original_command")
        or "",
        "aliases": list(item.get("aliases") or []),
        "description": item.get("description") or "",
        "permission": item.get("permission") or "everyone",
        "enabled": bool(item.get("enabled", True)),
        "plugin_activated": bool(item.get("plugin_activated", True)),
        "is_group": bool(item.get("is_group")),
        "is_sub_command": bool(
            item.get("is_sub_command") or item.get("parent_group_handler")
        ),
        "has_conflict": bool(item.get("has_conflict")),
    }


@register(
    PLUGIN_ID,
    "COSMOS-42-3",
    "在 WebUI 中查看已安装插件和全部指令，并逐条或按插件设置指令权限。",
    "1.0.0",
    "https://github.com/COSMOS-42-3/astrbot_plugin_perm_panel",
)
class PermPanelPlugin(Star):
    def __init__(self, context: Context, config=None):
        super().__init__(context)
        self.config = config or {}
        register_api = getattr(self.context, "register_web_api", None)
        if not callable(register_api):
            logger.warning("[perm-panel] register_web_api unavailable")
            return
        register_api(
            f"/{PLUGIN_ID}/overview",
            self.api_overview,
            ["GET"],
            "插件与指令总览",
        )
        register_api(
            f"/{PLUGIN_ID}/set_permission",
            self.api_set_permission,
            ["POST"],
            "设置单条指令权限",
        )
        register_api(
            f"/{PLUGIN_ID}/set_plugin_permission",
            self.api_set_plugin_permission,
            ["POST"],
            "批量设置一个插件的指令权限",
        )

    # ------------------------------------------------------------------
    # APIs
    # ------------------------------------------------------------------
    async def api_overview(self):
        try:
            raw = _flatten_commands(await list_commands())
        except Exception as exc:
            logger.exception(f"[perm-panel] list_commands failed: {exc}")
            return jsonify({"success": False, "error": "读取指令列表失败"}), 500

        commands = [_public_command(item) for item in raw]

        plugins: dict[str, dict] = {}
        for module_path, meta in list(star_map.items()):
            if meta is None:
                continue
            name = (
                getattr(meta, "name", None)
                or getattr(meta, "root_dir_name", None)
                or module_path
            )
            if not name:
                continue
            plugins[name] = {
                "name": name,
                "display_name": getattr(meta, "display_name", None) or name,
                "version": getattr(meta, "version", "") or "",
                "author": getattr(meta, "author", "") or "",
                "desc": getattr(meta, "short_desc", None)
                or getattr(meta, "desc", None)
                or "",
                "activated": bool(getattr(meta, "activated", True)),
                "reserved": bool(getattr(meta, "reserved", False)),
                "command_count": 0,
                "admin_count": 0,
            }

        for cmd in commands:
            plugin = cmd["plugin"] or "unknown"
            if plugin not in plugins:
                plugins[plugin] = {
                    "name": plugin,
                    "display_name": cmd["plugin_display_name"] or plugin,
                    "version": "",
                    "author": "",
                    "desc": "",
                    "activated": cmd["plugin_activated"],
                    "reserved": plugin == "builtin_commands",
                    "command_count": 0,
                    "admin_count": 0,
                }
            plugins[plugin]["command_count"] += 1
            if cmd["permission"] == "admin":
                plugins[plugin]["admin_count"] += 1

        if "builtin_commands" in plugins:
            plugins["builtin_commands"]["display_name"] = "内置指令"
            plugins["builtin_commands"]["desc"] = "AstrBot 自带指令"

        plugin_list = sorted(
            plugins.values(),
            key=lambda item: (
                0 if item["name"] == "builtin_commands" else 1,
                (item.get("display_name") or item["name"]).lower(),
            ),
        )
        commands.sort(
            key=lambda item: (
                (item.get("plugin_display_name") or "").lower(),
                (item.get("command") or "").lower(),
            )
        )

        admin_count = sum(1 for cmd in commands if cmd["permission"] == "admin")
        everyone_count = sum(
            1 for cmd in commands if cmd["permission"] in ("everyone", "member")
        )
        summary = {
            "plugins": len(plugin_list),
            "commands": len(commands),
            "admin": admin_count,
            "everyone": everyone_count,
            "other": len(commands) - admin_count - everyone_count,
        }
        return jsonify(
            {
                "success": True,
                "summary": summary,
                "plugins": plugin_list,
                "commands": commands,
            }
        )

    async def api_set_permission(self):
        payload = await request.get_json(force=True, silent=True)
        if not isinstance(payload, dict):
            return jsonify({"success": False, "error": "无效的请求体"}), 400

        handler = str(payload.get("handler_full_name") or "").strip()
        permission = str(payload.get("permission") or "").strip().lower()
        target = _PERMISSION_ALIASES.get(permission)
        if not handler or not target:
            return jsonify({"success": False, "error": "参数不完整或权限值无效"}), 400

        try:
            await update_command_permission(handler, target)
        except ValueError as exc:
            return jsonify({"success": False, "error": str(exc)}), 400
        except Exception as exc:
            logger.exception(f"[perm-panel] set_permission failed: {exc}")
            return jsonify({"success": False, "error": "设置失败"}), 500

        return jsonify({"success": True, "permission": target})

    async def api_set_plugin_permission(self):
        payload = await request.get_json(force=True, silent=True)
        if not isinstance(payload, dict):
            return jsonify({"success": False, "error": "无效的请求体"}), 400

        plugin = str(payload.get("plugin") or "").strip()
        permission = str(payload.get("permission") or "").strip().lower()
        target = _PERMISSION_ALIASES.get(permission)
        if not plugin or not target:
            return jsonify({"success": False, "error": "参数不完整或权限值无效"}), 400

        try:
            raw = _flatten_commands(await list_commands())
        except Exception as exc:
            logger.exception(f"[perm-panel] list_commands failed: {exc}")
            return jsonify({"success": False, "error": "读取指令列表失败"}), 500

        targets = list(
            {
                str(item["handler_full_name"]): item
                for item in raw
                if item.get("plugin") == plugin and item.get("handler_full_name")
            }.values()
        )
        if not targets:
            return jsonify({"success": False, "error": "该插件没有指令"}), 404

        updated = 0
        failed: list[dict] = []
        for item in targets:
            try:
                await update_command_permission(
                    str(item["handler_full_name"]), target
                )
                updated += 1
            except Exception as exc:
                failed.append(
                    {
                        "handler_full_name": item.get("handler_full_name"),
                        "error": str(exc),
                    }
                )

        return jsonify(
            {
                "success": not failed,
                "partial": bool(updated and failed),
                "total": len(targets),
                "permission": target,
                "updated": updated,
                "failed": failed,
                "error": (
                    f"已更新 {updated} 条，失败 {len(failed)} 条" if failed else ""
                ),
            }
        )
