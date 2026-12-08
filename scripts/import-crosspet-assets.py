import json
import os
import shutil
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CROSSPET_CHARS = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("CROSSPET_CHARS", "")
OUT_CHARS = os.path.join(ROOT, "assets", "characters")

# Map AgyPetSquad agent ID -> CrossPet character directory
AGENT_SOURCE = {
    "gemini": "gemini",
    "codex": "gpt",
    "claude": "claude",
    "deepseek": "deepseek",
}

# Canonical pose -> ordered candidate filenames in CrossPet
POSE_CANDIDATES = {
    "idle": ["idle.webp"],
    "idle2": ["idle-2.webp", "idle.webp"],
    "idle3": ["idle-3.webp", "idle.webp"],
    "thinking": ["thinking.webp", "thinking-2.webp", "idle.webp"],
    "deepthink": ["deepthink.webp", "thinking.webp", "thinking-2.webp"],
    "reading": ["reading.webp", "reading-2.webp", "thinking.webp"],
    "writing": ["writing.webp", "running.webp"],
    "running": ["running.webp", "writing.webp"],
    "searching": ["searching.webp", "reading.webp", "reading-2.webp"],
    "drawing": ["drawing.webp", "writing.webp"],
    "delegating": ["delegating.webp", "asking.webp", "thinking.webp"],
    "roll_call": ["roll_call.webp", "happy.webp", "happy-2.webp", "idle.webp"],
    "happy": ["happy.webp", "happy-2.webp", "proud.webp"],
    "proud": ["proud.webp", "happy.webp", "happy-2.webp"],
    "oops": ["oops.webp", "sorry.webp", "surprised.webp"],
    "asking": ["asking.webp", "listening.webp", "thinking.webp"],
    "sleeping": ["sleeping.webp", "sleeping-2.webp", "tired.webp"],
    "tired": ["tired.webp", "sleeping.webp", "sleeping-2.webp"],
    "pat": ["pat.webp", "pat-2.webp", "happy.webp", "happy-2.webp"],
    "bye": ["bye.webp", "idle.webp"],
    "hum": ["hum.webp", "idle-2.webp", "idle.webp"],
    "stretch": ["stretch.webp", "idle-3.webp", "idle.webp"],
    "float": ["float.webp", "hum.webp", "idle.webp"],
    "clawd": ["clawd.webp", "idle-2.webp", "idle.webp"],
    "eat": ["eat.webp", "idle-2.webp", "idle.webp"],
    "slack": ["slack.webp", "idle-3.webp", "idle.webp"],
    "avatar": ["avatar.webp", "portrait.webp", "idle.webp"],
    "mini": ["mini.webp", "avatar.webp", "idle.webp"],
}

AGENT_META = {
    "gemini": {
        "id": "gemini",
        "name": "氖基米",
        "title": "常驻主桌宠 · 总架构师",
        "accent": "#9b7bff",
        "accentSecondary": "#ff7ac8",
        "resident": True,
        "idleSpecial": ["float", "hum", "stretch"],
    },
    "codex": {
        "id": "codex",
        "name": "Codex",
        "title": "后端引擎 · 核心逻辑",
        "accent": "#6ec8ff",
        "accentSecondary": "#f1dca0",
        "resident": False,
        "idleSpecial": ["hum", "stretch"],
    },
    "claude": {
        "id": "claude",
        "name": "Claude",
        "title": "前端设计 · 视觉交互",
        "accent": "#ff8a4c",
        "accentSecondary": "#ffd166",
        "resident": False,
        "idleSpecial": ["clawd", "hum", "stretch"],
    },
    "deepseek": {
        "id": "deepseek",
        "name": "DeepSeek",
        "title": "深度推理 · 算法分析",
        "accent": "#4c8dff",
        "accentSecondary": "#7ee8fa",
        "resident": False,
        "idleSpecial": ["eat", "slack", "hum"],
    },
}


def main():
    if not os.path.isdir(CROSSPET_CHARS):
        raise SystemExit(f"CrossPet characters dir not found: {CROSSPET_CHARS}")

    os.makedirs(OUT_CHARS, exist_ok=True)
    # Preserve upstream CC BY-NC-SA 4.0 license verbatim
    shutil.copy2(os.path.join(CROSSPET_CHARS, "LICENSE.md"), os.path.join(OUT_CHARS, "LICENSE.md"))

    manifest = {
        "version": 2,
        "artSource": "https://github.com/lokicorvus/crosspet",
        "artLicense": "CC BY-NC-SA 4.0",
        "description": "Character art sourced from lokicorvus/crosspet (CC BY-NC-SA 4.0). Replace any file under assets/characters/<agent>/<pose>.webp or .png to customize.",
        "characters": {},
    }

    for agent_id, src_name in AGENT_SOURCE.items():
        src_dir = os.path.join(CROSSPET_CHARS, src_name)
        dst_dir = os.path.join(OUT_CHARS, agent_id)
        if os.path.isdir(dst_dir):
            shutil.rmtree(dst_dir)
        os.makedirs(dst_dir, exist_ok=True)

        # Read character lines from CrossPet character.json if available
        char_json_path = os.path.join(src_dir, "character.json")
        lines = {}
        if os.path.isfile(char_json_path):
            with open(char_json_path, "r", encoding="utf-8") as f:
                cdata = json.load(f)
                raw_lines = cdata.get("lines", {})
                for k in ("idle", "thinking", "deepthink", "reading", "writing", "running", "searching", "drawing", "delegating", "happy", "proud", "oops", "asking", "pat", "sleeping", "tired", "bye", "eat", "slack", "clawd"):
                    if k in raw_lines:
                        lines[k] = raw_lines[k]

        poses = {}
        copied_files = set()
        for pose, candidates in POSE_CANDIDATES.items():
            chosen = None
            for cand in candidates:
                cand_path = os.path.join(src_dir, cand)
                if os.path.isfile(cand_path):
                    chosen = cand
                    break
            if chosen:
                dst_file = f"{pose}.webp"
                shutil.copy2(os.path.join(src_dir, chosen), os.path.join(dst_dir, dst_file))
                poses[pose] = f"assets/characters/{agent_id}/{dst_file}"
                copied_files.add(dst_file)

        meta = dict(AGENT_META[agent_id])
        meta["poses"] = poses
        meta["lines"] = lines
        manifest["characters"][agent_id] = meta
        print(f"Imported {len(copied_files)} CrossPet poses for {agent_id} (from {src_name})")

    # Build crisp square plugin logo from CrossPet Gemini avatar/idle
    logo_src = os.path.join(OUT_CHARS, "gemini", "avatar.webp")
    if os.path.isfile(logo_src):
        img = Image.open(logo_src).convert("RGBA")
        size = 256
        canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        img.thumbnail((224, 224), Image.Resampling.LANCZOS)
        canvas.paste(img, ((size - img.width) // 2, (size - img.height) // 2), img)
        canvas.save(os.path.join(ROOT, "assets", "logo.png"), "PNG")
        print("Updated assets/logo.png from CrossPet Gemini avatar")

    manifest_path = os.path.join(OUT_CHARS, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print(f"Wrote {manifest_path}")


if __name__ == "__main__":
    main()
