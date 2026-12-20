from __future__ import annotations

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import json

try:
    import tomllib
except ModuleNotFoundError:
    tomllib = None

ROOT = Path(__file__).resolve().parents[1]
NON_PACKAGE_DIRS = {".git", "copy", "merge", "scripts", "tests"}
HEX40_RE = re.compile(r"^[0-9a-f]{40}$")

sys.path.insert(0, str(ROOT / "scripts"))
from merge_toml_keys import merge  # noqa: E402


def tracked_files() -> list[Path]:
    out = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        check=True,
    ).stdout
    return [
        ROOT / rel
        for rel in out.decode().split("\0")
        if rel and (ROOT / rel).is_file()
    ]


def parse_plugins() -> list[tuple[str, str, str]]:
    entries = []
    for lineno, raw in enumerate(
        (ROOT / "plugins.tsv").read_text().splitlines(), start=1
    ):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = raw.split("\t")
        if len(parts) != 3:
            raise AssertionError(f"plugins.tsv:{lineno}: expected 3 tab-separated columns")
        entries.append((parts[0], parts[1], parts[2]))
    return entries


def normalize_rift_binding(chord: str, modifiers: dict[str, str]) -> str:
    # Mirrors rift: a combination expands only as the leading "<name> + " prefix.
    head, sep, rest = chord.partition(" + ")
    if sep and head in modifiers:
        chord = f"{modifiers[head]} + {rest}"
    tokens = [t.strip() for t in chord.split("+") if t.strip()]
    if not tokens:
        return ""
    key = tokens[-1].upper()
    mods = sorted(m.upper() for m in tokens[:-1])
    return "+".join([*mods, key])


class RepoInvariantsTest(unittest.TestCase):
    def test_packages_match_repo_directories(self):
        install_src = (ROOT / "install.sh").read_text()
        match = re.search(r"^PACKAGES=\(([^)]+)\)", install_src, re.M)
        self.assertIsNotNone(match, "PACKAGES=(...) missing in install.sh")
        declared = match.group(1).split()
        self.assertEqual(len(declared), len(set(declared)), "duplicate entries in PACKAGES")

        on_disk = sorted(
            p.name
            for p in ROOT.iterdir()
            if p.is_dir() and p.name not in NON_PACKAGE_DIRS and not p.name.startswith(".")
        )
        self.assertEqual(
            declared,
            on_disk,
            "PACKAGES in install.sh must match stow package directories 1:1 (sorted)",
        )

    def test_plugins_manifest_is_pinned_and_referenced(self):
        entries = parse_plugins()
        self.assertGreaterEqual(len(entries), 3)

        consumers = (
            (ROOT / "zsh/.zshrc").read_text()
            + "\n"
            + (ROOT / "tmux/.config/tmux/tmux.conf").read_text()
        )
        seen_paths: set[str] = set()
        for rel_path, url, commit in entries:
            self.assertNotIn(rel_path, seen_paths, f"duplicate plugin path: {rel_path}")
            seen_paths.add(rel_path)
            self.assertFalse(rel_path.startswith("/"), f"plugin path must be relative: {rel_path}")
            self.assertNotIn("..", Path(rel_path).parts, f"plugin path escapes HOME: {rel_path}")
            self.assertTrue(url.startswith("https://"), f"plugin URL must use https: {url}")
            self.assertRegex(commit, HEX40_RE, f"plugin commit must be 40-char lowercase SHA: {commit}")
            self.assertIn(rel_path, consumers, f"unreferenced plugin in plugins.tsv: {rel_path}")

    def test_brewfile_has_no_duplicates(self):
        seen: set[tuple[str, str]] = set()
        for lineno, line in enumerate((ROOT / "Brewfile").read_text().splitlines(), start=1):
            m = re.match(r'^\s*(tap|brew|cask)\s+"([^"]+)"', line)
            if not m:
                continue
            key = (m.group(1), m.group(2))
            self.assertNotIn(key, seen, f"Brewfile:{lineno}: duplicate {key[0]} {key[1]!r}")
            seen.add(key)

    def test_no_secrets_or_emails_in_repo_files(self):
        forbidden = [
            re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
            re.compile(r"\bghp_[A-Za-z0-9]{20,}\b"),
            re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
            re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
        ]
        email_re = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
        allowed_emails = {"you@company.com"}

        hits: list[str] = []
        for path in tracked_files():
            try:
                text = path.read_text()
            except UnicodeDecodeError:
                continue
            rel = path.relative_to(ROOT)
            for lineno, line in enumerate(text.splitlines(), start=1):
                for pat in forbidden:
                    if pat.search(line):
                        hits.append(f"{rel}:{lineno}: matched {pat.pattern}")
                for email in email_re.findall(line):
                    if email.lower() not in allowed_emails:
                        hits.append(f"{rel}:{lineno}: unexpected email {email}")

        self.assertEqual(hits, [], "secret/email leaks found:\n" + "\n".join(hits))

    def test_shell_scripts_are_macos_bash_3_2_compatible(self):
        bash4_patterns = [
            (r"\bdeclare\s+-[A-Za-z]*[An]", "declare -A / -n"),
            (r"\b(mapfile|readarray)\b", "mapfile/readarray"),
            (r"\|&", "|& pipe"),
            (r"&>>", "&>> redirect"),
            (r"\$\{[^}]*(,,|\^\^)\}", "bash 4 case modification"),
            (r"\bcoproc\b", "coproc"),
            (r";;&", ";;& case fallthrough"),
        ]
        hits: list[str] = []
        for name in ("install.sh", "macos-defaults.sh"):
            script_path = ROOT / name
            res = subprocess.run(["bash", "-n", str(script_path)], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
            for lineno, line in enumerate(script_path.read_text().splitlines(), start=1):
                stripped = line.lstrip()
                if stripped.startswith("#"):
                    continue
                for pat, label in bash4_patterns:
                    if re.search(pat, line):
                        hits.append(f"{name}:{lineno}: {label}: {stripped}")
        self.assertEqual(hits, [], "Bash 4+ syntax found:\n" + "\n".join(hits))

    @unittest.skipIf(tomllib is None, "needs Python 3.11+ tomllib")
    def test_all_toml_files_parse_and_rift_invariants_hold(self):
        toml_files = [p for p in tracked_files() if p.suffix == ".toml"]
        self.assertGreaterEqual(len(toml_files), 7)
        parsed: dict[str, dict] = {}
        for path in toml_files:
            rel = path.relative_to(ROOT).as_posix()
            with path.open("rb") as f:
                parsed[rel] = tomllib.load(f)

        self.assertIs(parsed["uv/.config/uv/uv.toml"].get("system-certs"), True)

        rift = parsed["rift/.config/rift/config.toml"]
        vw = rift["virtual_workspaces"]
        names = vw["workspace_names"]
        self.assertEqual(len(names), len(set(names)), "duplicate rift workspace_names")
        self.assertEqual(vw["default_workspace_count"], len(names))
        name_set = set(names)
        for rule in vw.get("app_rules", []):
            if "workspace" in rule:
                self.assertIn(rule["workspace"], name_set)

        modifiers = rift.get("modifier_combinations", {})
        seen_keys: dict[str, str] = {}
        for chord, action in rift["keys"].items():
            norm = normalize_rift_binding(chord, modifiers)
            self.assertNotIn(norm, seen_keys, f"duplicate rift binding {norm}")
            seen_keys[norm] = chord
            for step in action if isinstance(action, list) else [action]:
                if not isinstance(step, dict):
                    continue
                for key in ("switch_to_workspace", "move_window_to_workspace"):
                    if key in step:
                        idx = step[key]
                        self.assertIsInstance(idx, int)
                        self.assertTrue(0 <= idx < len(names), f"{chord} {key}={idx} out of range")

        self.assertEqual(
            rift["settings"]["drag_drop"]["modifier"].lower(),
            modifiers["super"].lower(),
            "rift drag_drop.modifier must be the super modifier",
        )

    def test_gitconfig_parses_and_theme_palette_stays_in_sync(self):
        res = subprocess.run(
            ["git", "config", "--file", str(ROOT / "git/.gitconfig"), "--list"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        cfg = dict(line.split("=", 1) for line in res.stdout.splitlines() if "=" in line)

        self.assertEqual(cfg.get("include.path"), "~/.gitconfig.local")
        self.assertNotIn("worktree.userelativepaths", cfg)
        self.assertNotIn("core.editor", cfg)
        self.assertEqual(cfg.get("delta.dark"), "true")
        self.assertEqual(cfg.get("delta.syntax-theme"), "ansi")

        tmux_theme = (ROOT / "tmux/.config/tmux/theme.conf").read_text()
        palette = dict(re.findall(r'set -ogq @theme_(\w+) "(#[0-9a-f]{6})"', tmux_theme))
        self.assertEqual(cfg.get("delta.line-numbers-minus-style"), palette["error"])
        self.assertEqual(cfg.get("delta.line-numbers-plus-style"), palette["success"])
        self.assertEqual(cfg.get("delta.line-numbers-zero-style"), palette["overlay0"])

        fzf_theme = (ROOT / "zsh/.config/zsh/fzf-theme").read_text()
        for token, key in [
            ("fg", "text"),
            ("hl", "accent"),
            ("bg+", "surface0"),
            ("disabled", "muted"),
            ("marker", "success"),
            ("header", "info"),
            ("border", "overlay0"),
            ("selected-bg", "surface1"),
        ]:
            self.assertIn(f"{token}:{palette[key]}", fzf_theme)


class AgentConfigTest(unittest.TestCase):
    def test_claude_md_imports_are_the_parts_codex_gets(self):
        imports = [
            line[len("@~/"):]
            for line in (ROOT / "claude/.claude/CLAUDE.md").read_text().splitlines()
            if line.startswith("@~/")
        ]
        m = re.search(r"^AGENTS_PARTS=\(([^)]+)\)", (ROOT / "install.sh").read_text(), re.M)
        self.assertIsNotNone(m)
        self.assertEqual(imports, m.group(1).split())

    def test_claude_hooks_only_call_shipped_scripts(self):
        settings = json.loads((ROOT / "claude/.claude/settings.json").read_text())
        for groups in settings.get("hooks", {}).values():
            for group in groups:
                for hook in group["hooks"]:
                    cmd = hook["command"].replace("$HOME/", "")
                    shipped = [p for p in ROOT.glob(f"*/{cmd.split()[0]}") if p.is_file()]
                    self.assertTrue(shipped, f"hook command not shipped by any package: {hook['command']}")


class MergeTomlKeysTest(unittest.TestCase):
    OWNED = 'model = "a"\n\n[agents]\nsub = "b"\n\n[new]\nx = 1\n'

    def test_sets_owned_keys_and_keeps_app_state(self):
        dest = 'model = "old"\nother = true\n\n[agents]\nsub = "old"\nkeep = 1\n\n[projects."/x"]\ntrust = "t"\n'
        out = merge(self.OWNED, dest)
        self.assertEqual(merge(self.OWNED, out), out, "merge must be idempotent")
        if tomllib is not None:
            data = tomllib.loads(out)
            self.assertEqual(data["model"], "a")
            self.assertIs(data["other"], True)
            self.assertEqual(data["agents"], {"sub": "b", "keep": 1})
            self.assertEqual(data["projects"]["/x"], {"trust": "t"})
            self.assertEqual(data["new"], {"x": 1})

    def test_empty_destination_gets_the_owned_file(self):
        out = merge(self.OWNED, "")
        self.assertTrue(out.startswith('model = "a"\n'))
        self.assertEqual(merge(self.OWNED, out), out)

    def test_multiline_values_are_not_mistaken_for_headers(self):
        dest = 'args = [\n  ["x"],\n]\n\n[agents]\nsub = "old"\n'
        out = merge(self.OWNED, dest)
        self.assertIn('args = [\n  ["x"],\n]', out)
        self.assertEqual(out.count("[agents]"), 1)

    def test_refuses_to_replace_a_multiline_owned_value(self):
        with self.assertRaises(ValueError):
            merge(self.OWNED, 'model = """\nx\n"""\n')


@unittest.skipUnless(shutil.which("zsh"), "needs zsh")
class ZshBehaviorTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        (self.home / ".config/zsh").mkdir(parents=True)
        for rel in (
            ".zshenv",
            ".zprofile",
            ".zshrc",
            ".config/zsh/git-aliases.zsh",
            ".config/zsh/fzf-theme",
        ):
            (self.home / rel).symlink_to(ROOT / "zsh" / rel)

    def run_zsh(self, args: list[str], extra_env: dict[str, str] | None = None):
        env = {
            "HOME": str(self.home),
            "ZDOTDIR": str(self.home),
            "PATH": "/usr/bin:/bin",
            "TERM": "xterm-256color",
        }
        if extra_env:
            env.update(extra_env)
        return subprocess.run(
            ["zsh", *args],
            env=env,
            capture_output=True,
            text=True,
            timeout=10,
        )

    def test_non_interactive_zshrc_returns_before_aliases(self):
        res = self.run_zsh(
            [
                "-f",
                "-c",
                'source "$HOME/.zshrc"; echo "ls=${aliases[ls]:-none} title=$(( $+functions[_set_title] ))"',
            ]
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout.strip(), "ls=none title=0")

    def test_agent_mode_sets_safe_options_and_skips_aliases(self):
        for var in ("CLAUDECODE", "AI_AGENT"):
            with self.subTest(var=var):
                res = self.run_zsh(
                    [
                        "-i",
                        "-c",
                        'echo "nonomatch=${options[nonomatch]} noequals=${options[noequals]} '
                        'ls=${aliases[ls]:-none} cat=${aliases[cat]:-none}"',
                    ],
                    extra_env={var: "1"},
                )
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertEqual(
                    res.stdout.strip(),
                    "nonomatch=on noequals=on ls=none cat=none",
                )

    @unittest.skipIf(tomllib is None, "needs Python 3.11+ tomllib")
    def test_atuin_and_zsh_secret_history_filters_agree(self):
        atuin_cfg = tomllib.loads((ROOT / "atuin/.config/atuin/config.toml").read_text())
        atuin_patterns = [re.compile(p) for p in atuin_cfg["history_filter"]]

        secret_samples = [
            "export AWS_ACCESS_KEY_ID=" + "AKIA" + "1234567890ABCDEF",
            "echo " + "AKIA" + "1234567890ABCDEF",
            "export API_KEY=supersecret",
            "curl -H 'Authorization: Bearer val123' https://example.com",
            "export MY_GH=" + "ghp_" + "1234567890abcdefghij",
            "echo " + "github_pat_" + "11abcdef0123456789",
            "echo xoxb-123456-789012",
            "mysql -u root --password=hunter2",
            "kubectl config set-credentials dev --client-key=key.pem",
            "curl -X POST https://hooks.slack.com/services/T00/B00/XXX",
            "export CLIENT_SECRET=xyz",
            "curl --header 'x-api-key: 999' https://example.com",
            "export PRIVATE_KEY=abc",
        ]
        benign_samples = [
            "cat README.md",
            "grep thread src/main.rs",
            "git status -s",
            "just check",
            "mise install",
            "ls -la",
        ]

        for sample in secret_samples:
            self.assertTrue(
                any(p.search(sample) for p in atuin_patterns),
                f"atuin history_filter missed secret: {sample!r}",
            )
        for sample in benign_samples:
            self.assertFalse(
                any(p.search(sample) for p in atuin_patterns),
                f"atuin history_filter false positive: {sample!r}",
            )

        lines = ['(( ${zshaddhistory_functions[(Ie)_history_keep_secrets_out]} )) || echo "HOOK_MISSING"']
        for sample in secret_samples:
            lines.append(f'_history_keep_secrets_out {sample!r} && echo "LEAK:{sample}"')
        for sample in benign_samples:
            lines.append(f'_history_keep_secrets_out {sample!r} || echo "BLOCKED:{sample}"')
        lines.append("echo DONE")

        res = self.run_zsh(["-i", "-c", "\n".join(lines)])
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout.strip(), "DONE")

    def test_zshenv_local_path_survives_path_helper_nested_login_and_resource(self):
        (self.home / ".zshenv.local").write_text('export PATH="/work/custom/bin:$PATH"\n')
        for label, init_path in [
            ("fresh-login", "/usr/bin:/bin"),
            ("nested-tmux-login", "/work/custom/bin:/usr/bin:/bin"),
        ]:
            with self.subTest(case=label):
                res = self.run_zsh(
                    [
                        "-f",
                        "-c",
                        "setopt login; "
                        'source "$HOME/.zshenv"; '
                        'PATH="/usr/bin:/bin:$PATH"; '
                        'source "$HOME/.zprofile"; '
                        'after1="${path[1]}"; '
                        'source "$HOME/.zprofile"; '
                        'echo "after1=$after1 after2=${path[1]} zshenv_set=$(( $+_zshenv_path )) user_set=$(( $+_user_path ))"',
                    ],
                    extra_env={"PATH": init_path},
                )
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertEqual(
                    res.stdout.strip(),
                    "after1=/work/custom/bin after2=/work/custom/bin zshenv_set=0 user_set=0",
                )

    def test_interactive_vi_mode_bindings_and_gdv_editor_dispatch(self):
        stub_bin = self.home / "stub-bin"
        stub_bin.mkdir()
        (stub_bin / "git").write_text("#!/bin/sh\necho diff-out\n")
        (stub_bin / "git").chmod(0o755)
        for name in ("vim", "nvim"):
            p = stub_bin / name
            p.write_text(f'#!/bin/sh\nprintf "%s:%s\\n" "{name}" "$*"\n')
            p.chmod(0o755)

        res = self.run_zsh(
            [
                "-i",
                "-c",
                'echo "kt=$KEYTIMEOUT"; '
                'bindkey -M viins "^?"; '
                'bindkey -M viins "^H"; '
                'EDITOR=nvim gdv; '
                'EDITOR="code --wait" gdv',
            ],
            extra_env={"PATH": f"{stub_bin}:/usr/bin:/bin"},
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        lines = res.stdout.strip().splitlines()
        self.assertEqual(lines[0], "kt=1")
        self.assertIn("backward-delete-char", lines[1])
        self.assertIn("backward-delete-char", lines[2])
        self.assertEqual(lines[3], "nvim:-R -")
        self.assertEqual(lines[4], "vim:-R -")


@unittest.skipUnless(shutil.which("tmux"), "needs tmux")
class TmuxConfigTest(unittest.TestCase):
    def test_config_files_parse(self):
        with tempfile.TemporaryDirectory() as td:
            socket = str(Path(td) / "sock")
            env = {k: v for k, v in os.environ.items() if k not in ("TMUX", "TMUX_PANE")}
            env["SHELL"] = "/bin/sh"
            subprocess.run(
                ["tmux", "-S", socket, "-f", "/dev/null", "new-session", "-d", "-s", "t", "sleep", "30"],
                env=env,
                check=True,
                timeout=10,
            )
            try:
                for name in ("tmux.conf", "theme.conf"):
                    with self.subTest(name=name):
                        res = subprocess.run(
                            ["tmux", "-S", socket, "-f", "/dev/null", "source-file", "-n", str(ROOT / "tmux/.config/tmux" / name)],
                            env=env,
                            capture_output=True,
                            text=True,
                            timeout=10,
                        )
                        self.assertEqual(res.returncode, 0, res.stderr)
            finally:
                subprocess.run(["tmux", "-S", socket, "-f", "/dev/null", "kill-server"], env=env)


class InstallerTest(unittest.TestCase):
    def test_dry_run_handles_conflicts_folded_links_and_shadows(self):
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            (home / ".gitconfig").write_text("existing\n")
            (home / ".config").mkdir()
            foreign = Path(td) / "foreign-yazi"
            foreign.mkdir()
            (home / ".config/yazi").symlink_to(foreign)
            (home / ".config/bat").symlink_to(ROOT / "bat/.config/bat")
            (home / ".tmux.conf").write_text("legacy\n")
            (home / ".config/ghostty").mkdir()
            (home / ".config/ghostty/config.ghostty").write_text("shadow\n")

            env = {"HOME": str(home), "PATH": os.environ.get("PATH", "/usr/bin:/bin")}
            res = subprocess.run(
                [str(ROOT / "install.sh"), "--dry-run"],
                env=env,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("Backing up", res.stdout)
            self.assertIn(".gitconfig", res.stdout)
            self.assertIn(".config/yazi", res.stdout)
            self.assertEqual(
                res.stdout.count(f"Backing up {home}/.config/yazi"),
                1,
                "symlinked parent dir with multiple files must only be backed up once",
            )
            self.assertIn(f"[dry-run] rm {home}/.config/bat", res.stdout)
            self.assertIn("[dry-run] plugin .fzf-tab", res.stdout)
            self.assertIn(".tmux.conf", res.stderr)
            self.assertIn("config.ghostty", res.stderr)
            self.assertEqual((home / ".gitconfig").read_text(), "existing\n")

    def test_doctor_reports_missing_links_plugins_and_identity(self):
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            (home / ".zshrc.local").write_text("if true; then\n")
            env = {"HOME": str(home), "PATH": os.environ.get("PATH", "/usr/bin:/bin")}
            res = subprocess.run(
                [str(ROOT / "install.sh"), "--doctor", "--no-brew"],
                env=env,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("Not linked:", res.stderr)
            self.assertIn("Missing plugin:", res.stderr)
            self.assertIn("Missing ~/.gitconfig.local", res.stderr)
            if shutil.which("zsh"):
                self.assertIn("Syntax error in", res.stderr)

    def test_install_ignore_regex_handles_files_dirs_and_xdg_local(self):
        install_src = (ROOT / "install.sh").read_text()
        match = re.search(r"^IGNORE_RE='([^']+)'", install_src, re.M)
        self.assertIsNotNone(match, "IGNORE_RE missing in install.sh")
        path_re = re.compile(rf"(^|/){match.group(1)}(/|$)")

        for ignored in (
            ".DS_Store",
            ".config/bat/.DS_Store",
            ".config/mise/mise.lock",
            ".config/ghostty/local",
            ".config/zsh/local/work.zsh",
            ".zshrc.local",
            ".config/zsh/git-aliases.zsh.zwc",
            ".config/zsh/git-aliases.zsh.zwc.123",
        ):
            self.assertIsNotNone(path_re.search(ignored), f"expected ignored: {ignored}")

        for kept in (
            ".local/bin/tool",
            ".config/bat/foo.DS_Store",
            ".config/zsh/git-aliases.zsh",
            ".config/uv/uv.toml",
        ):
            self.assertIsNone(path_re.search(kept), f"unexpectedly ignored: {kept}")

    def test_macos_defaults_dry_run(self):
        res = subprocess.run(
            [str(ROOT / "macos-defaults.sh"), "--dry-run"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("[dry-run] defaults write NSGlobalDomain KeyRepeat -int 2", res.stdout)
        self.assertIn("[dry-run] killall Finder Dock", res.stdout)


if __name__ == "__main__":
    unittest.main()
