"""Offline unit tests for astrbot_plugin_perm_panel (no live AstrBot required)."""

from __future__ import annotations

import importlib.util
import json
import sys
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_plugin_module(
    *,
    commands_source=None,
    update_fn=None,
    star_map_data=None,
    request_payload_box=None,
):
    """Import main.py cleanly with lightweight stubs for astrbot and quart."""
    commands_source = commands_source or (lambda: [])
    update_fn = update_fn or (lambda handler, perm: None)
    star_map_data = star_map_data if star_map_data is not None else {}
    request_payload_box = (
        request_payload_box if request_payload_box is not None else {"value": None}
    )

    saved = {}
    stub_names = [
        "quart",
        "astrbot",
        "astrbot.api",
        "astrbot.api.star",
        "astrbot.core",
        "astrbot.core.star",
        "astrbot.core.star.command_management",
        "astrbot.core.star.filter",
        "astrbot.core.star.filter.permission",
        "astrbot.core.star.star",
    ]
    for name in stub_names:
        if name in sys.modules:
            saved[name] = sys.modules[name]

    def make_mod(name):
        mod = types.ModuleType(name)
        sys.modules[name] = mod
        return mod

    quart_mod = make_mod("quart")
    quart_mod.jsonify = lambda data: data

    class _FakeRequest:
        async def get_json(self, force=True, silent=True):
            return request_payload_box["value"]

    quart_mod.request = _FakeRequest()

    make_mod("astrbot")
    api_mod = make_mod("astrbot.api")

    class _Logger:
        def __init__(self):
            self.records = []

        def warning(self, msg):
            self.records.append(("warning", msg))

        def exception(self, msg):
            self.records.append(("exception", msg))

    api_mod.logger = _Logger()

    api_star_mod = make_mod("astrbot.api.star")

    class _Star:
        def __init__(self, context):
            self.context = context

    class _Context:
        pass

    def _register(*args, **kwargs):
        def decorator(cls):
            cls._registered_args = args
            return cls

        return decorator

    api_star_mod.Context = _Context
    api_star_mod.Star = _Star
    api_star_mod.register = _register

    make_mod("astrbot.core")
    make_mod("astrbot.core.star")

    cmd_mod = make_mod("astrbot.core.star.command_management")

    async def _list_commands():
        res = commands_source()
        if hasattr(res, "__await__"):
            return await res
        return res

    async def _update_command_permission(handler, target):
        res = update_fn(handler, target)
        if hasattr(res, "__await__"):
            return await res
        return res

    cmd_mod.list_commands = _list_commands
    cmd_mod.update_command_permission = _update_command_permission

    make_mod("astrbot.core.star.filter")
    perm_mod = make_mod("astrbot.core.star.filter.permission")
    perm_mod.COMMAND_PERMISSION_TYPES = {
        "admin": "ADMIN",
        "member": "MEMBER",
        "group_admin": "GROUP_ADMIN",
        "shared_group_admin": "SHARED_GROUP_ADMIN",
    }

    star_mod = make_mod("astrbot.core.star.star")
    star_mod.star_map = star_map_data

    try:
        spec = importlib.util.spec_from_file_location(
            "perm_panel_main_under_test", ROOT / "main.py"
        )
        module = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(module)
        return module, api_mod.logger
    finally:
        for name in stub_names:
            if name in saved:
                sys.modules[name] = saved[name]
            else:
                sys.modules.pop(name, None)


class MetadataAndFilesTest(unittest.TestCase):
    def test_required_plugin_files_exist(self):
        required = [
            "metadata.yaml",
            "main.py",
            "_conf_schema.json",
            "README.md",
            "LICENSE",
            "views/permissions/index.html",
            "views/permissions/app.js",
            "views/permissions/style.css",
            ".astrbot-plugin/i18n/zh-CN.json",
            ".astrbot-plugin/i18n/en-US.json",
        ]
        for rel in required:
            self.assertTrue((ROOT / rel).is_file(), f"Missing file: {rel}")

    def test_metadata_yaml_fields(self):
        text = (ROOT / "metadata.yaml").read_text(encoding="utf-8")
        for key in ("name:", "display_name:", "short_desc:", "desc:", "version:", "author:", "repo:", "astrbot_version:"):
            self.assertIn(key, text)
        self.assertIn("name: astrbot_plugin_perm_panel", text)

    def test_json_configs_are_valid(self):
        schema = json.loads((ROOT / "_conf_schema.json").read_text(encoding="utf-8"))
        self.assertIsInstance(schema, dict)

        for locale in ("zh-CN.json", "en-US.json"):
            data = json.loads(
                (ROOT / ".astrbot-plugin/i18n" / locale).read_text(encoding="utf-8")
            )
            self.assertIn("permissions", data.get("views", {}))
            self.assertIn("title", data["views"]["permissions"])
            self.assertIn("permissions", data.get("pages", {}))


class PermPanelBackendTest(unittest.IsolatedAsyncioTestCase):
    async def test_registers_three_web_apis(self):
        module, _ = _load_plugin_module()
        routes = []

        class _Ctx:
            def register_web_api(self, route, handler, methods, desc):
                routes.append((route, tuple(methods), desc))

        module.PermPanelPlugin(_Ctx())
        self.assertEqual(
            [(r, m) for r, m, _ in routes],
            [
                ("/astrbot_plugin_perm_panel/overview", ("GET",)),
                ("/astrbot_plugin_perm_panel/set_permission", ("POST",)),
                ("/astrbot_plugin_perm_panel/set_plugin_permission", ("POST",)),
            ],
        )

    async def test_overview_flattens_sorts_and_summarizes(self):
        star_map_data = {
            "builtin": types.SimpleNamespace(
                name="builtin_commands",
                display_name="builtin_commands",
                version="4.29.1",
                author="AstrBot",
                short_desc="core",
                activated=True,
                reserved=True,
            ),
            "plug.alpha": types.SimpleNamespace(
                name="alpha_plugin",
                display_name="Alpha Plugin",
                version="1.2.0",
                author="dev",
                short_desc="alpha desc",
                activated=True,
                reserved=False,
            ),
            "plug.empty": types.SimpleNamespace(
                name="empty_plugin",
                display_name="Empty Plugin",
                version="0.1.0",
                author="dev",
                short_desc="",
                activated=False,
                reserved=False,
            ),
        }
        raw_commands = [
            {
                "handler_full_name": "builtin.sid",
                "plugin": "builtin_commands",
                "effective_command": "sid",
                "permission": "admin",
                "description": "show session id",
            },
            {
                "handler_full_name": "alpha.group",
                "plugin": "alpha_plugin",
                "effective_command": "music",
                "permission": "member",
                "is_group": True,
                "sub_commands": [
                    {
                        "handler_full_name": "alpha.group.play",
                        "plugin": "alpha_plugin",
                        "effective_command": "music play",
                        "parent_group_handler": "alpha.group",
                        "permission": "shared_group_admin",
                        "aliases": ["play"],
                    }
                ],
            },
            {
                "handler_full_name": "extra.ping",
                "plugin": "unregistered_plugin",
                "effective_command": "ping",
                "permission": "group_admin",
            },
        ]

        module, _ = _load_plugin_module(
            commands_source=lambda: raw_commands,
            star_map_data=star_map_data,
        )
        plugin = module.PermPanelPlugin(types.SimpleNamespace())
        resp = await plugin.api_overview()

        self.assertTrue(resp["success"])
        self.assertEqual(
            resp["summary"],
            {"plugins": 4, "commands": 4, "admin": 1, "everyone": 1, "other": 2},
        )
        # builtin_commands must appear first with Chinese display name.
        self.assertEqual(resp["plugins"][0]["name"], "builtin_commands")
        self.assertEqual(resp["plugins"][0]["display_name"], "内置指令")
        self.assertEqual(resp["plugins"][0]["admin_count"], 1)

        by_hfn = {c["handler_full_name"]: c for c in resp["commands"]}
        self.assertTrue(by_hfn["alpha.group.play"]["is_sub_command"])
        self.assertEqual(by_hfn["alpha.group.play"]["permission"], "shared_group_admin")
        self.assertEqual(by_hfn["extra.ping"]["permission"], "group_admin")

    async def test_set_permission_supports_all_four_levels_and_rejects_bad_input(self):
        calls = []
        payload_box = {"value": None}

        def _update(handler, perm):
            calls.append((handler, perm))
            if handler == "missing":
                raise ValueError("not found")

        module, _ = _load_plugin_module(
            update_fn=_update,
            request_payload_box=payload_box,
        )
        plugin = module.PermPanelPlugin(types.SimpleNamespace())

        for requested, expected in [
            ("everyone", "member"),
            ("member", "member"),
            ("group_admin", "group_admin"),
            ("shared_group_admin", "shared_group_admin"),
            ("admin", "admin"),
        ]:
            payload_box["value"] = {
                "handler_full_name": "p.cmd",
                "permission": requested,
            }
            resp = await plugin.api_set_permission()
            self.assertEqual(resp, {"success": True, "permission": expected})

        self.assertEqual(
            calls,
            [
                ("p.cmd", "member"),
                ("p.cmd", "member"),
                ("p.cmd", "group_admin"),
                ("p.cmd", "shared_group_admin"),
                ("p.cmd", "admin"),
            ],
        )

        # Invalid permission
        payload_box["value"] = {"handler_full_name": "p.cmd", "permission": "root"}
        body, status = await plugin.api_set_permission()
        self.assertEqual(status, 400)
        self.assertFalse(body["success"])

        # Non-dict JSON body
        for bad_body in (None, [], "text", 123):
            payload_box["value"] = bad_body
            body, status = await plugin.api_set_permission()
            self.assertEqual(status, 400)
            self.assertFalse(body["success"])

        # Core ValueError maps to 400
        payload_box["value"] = {"handler_full_name": "missing", "permission": "admin"}
        body, status = await plugin.api_set_permission()
        self.assertEqual(status, 400)
        self.assertEqual(body["error"], "not found")

    async def test_set_plugin_permission_deduplicates_and_reports_partial_failures(self):
        calls = []
        payload_box = {"value": {"plugin": "demo", "permission": "admin"}}
        raw_commands = [
            {
                "plugin": "demo",
                "handler_full_name": "demo.ok",
                "sub_commands": [
                    {"plugin": "demo", "handler_full_name": "demo.bad"},
                ],
            },
            # Duplicate handler_full_name must only be updated once
            {"plugin": "demo", "handler_full_name": "demo.ok"},
            {"plugin": "other", "handler_full_name": "other.cmd"},
        ]

        def _update(handler, perm):
            calls.append((handler, perm))
            if handler == "demo.bad":
                raise ValueError("readonly handler")

        module, _ = _load_plugin_module(
            commands_source=lambda: raw_commands,
            update_fn=_update,
            request_payload_box=payload_box,
        )
        plugin = module.PermPanelPlugin(types.SimpleNamespace())

        resp = await plugin.api_set_plugin_permission()
        self.assertFalse(resp["success"])
        self.assertTrue(resp["partial"])
        self.assertEqual(resp["total"], 2)
        self.assertEqual(resp["updated"], 1)
        self.assertEqual(
            resp["failed"],
            [{"handler_full_name": "demo.bad", "error": "readonly handler"}],
        )
        self.assertEqual(calls, [("demo.ok", "admin"), ("demo.bad", "admin")])

        # Plugin with no commands -> 404
        payload_box["value"] = {"plugin": "ghost", "permission": "everyone"}
        body, status = await plugin.api_set_plugin_permission()
        self.assertEqual(status, 404)
        self.assertFalse(body["success"])


if __name__ == "__main__":
    unittest.main()
