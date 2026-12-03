import json
import os
import sqlite3
import uuid
from contextlib import closing, contextmanager
from pathlib import Path

from aiohttp import web
import comfy.samplers
import folder_paths
from server import PromptServer

from .settings import DEFAULTS, group_name, profile

if os.name == "nt":
    import winreg

routes = PromptServer.instance.routes
API = "/generation-control-hub"
STARTERS = {}
STARTER_INFO = {}
for medium, filename in (("image", "official_presets.json"), ("video", "official_video_presets.json")):
    with Path(__file__).with_name(filename).open(encoding="utf-8") as source:
        for family, models in json.load(source).items():
            for name, preset in models.items():
                if name in STARTERS:
                    raise ValueError(f"Identifiant de préréglage en double : {name}")
                STARTERS[name] = preset["settings"]
                STARTER_INFO[name] = {"medium": medium, "family": family, "source": preset["source"],
                                      "note": preset.get("note", ""), "label": preset.get("label", name)}


def documents_folder():
    if os.name == "nt":
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as key:
                return Path(os.path.expandvars(winreg.QueryValueEx(key, "Personal")[0]))
        except FileNotFoundError:
            pass
    elif os.name == "posix":
        config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "user-dirs.dirs"
        if config.is_file():
            for line in config.read_text(encoding="utf-8").splitlines():
                key, _, value = line.strip().partition("=")
                if key == "XDG_DOCUMENTS_DIR":
                    folder = Path(os.path.expandvars(value.strip('"')))
                    if folder.is_absolute():
                        return folder
    return Path.home() / "Documents"


@contextmanager
def library(request):
    legacy = PromptServer.instance.user_manager.get_request_user_filepath(request, "generation-control-hub/profiles.json", create_dir=False)
    if not legacy:
        raise web.HTTPForbidden()
    legacy = Path(legacy)
    folder = documents_folder() / "Comfyui Light_x02" / "ComfyUI-Lightx02-Image-Studio" / "Generation Control Hub"
    user = legacy.parent.parent.name
    if user != "default":
        folder = folder / "users" / user
    folder.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(folder / "profiles.sqlite3")) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE")
        if db.execute("PRAGMA user_version").fetchone()[0] == 0:
            db.execute("CREATE TABLE groups (name TEXT PRIMARY KEY NOT NULL)")
            db.execute("CREATE TABLE profiles (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL, group_name TEXT "
                       "REFERENCES groups(name) ON UPDATE CASCADE ON DELETE SET NULL)")
            if legacy.is_file():
                for identifier, record in json.loads(legacy.read_text("utf-8")).items():
                    db.execute("INSERT INTO profiles(id,data) VALUES (?,?)", (identifier, json.dumps(record, ensure_ascii=False)))
            db.execute("PRAGMA user_version=1")
        yield db, folder


def contents(db):
    return {"groups": [r[0] for r in db.execute("SELECT name FROM groups ORDER BY name")],
            "profiles": {key: {**json.loads(data), "group": group or ""} for key, data, group
                         in db.execute("SELECT id,data,group_name FROM profiles")}}


def conflict(db, message):
    return web.json_response({"error": message, **contents(db)}, status=409)


def storage_error():
    return web.json_response({"error": "Impossible d’accéder aux profils dans Documents. Vérifie les droits du dossier."}, status=500)


@routes.get(API + "/catalog")
async def catalog(request):
    k = comfy.samplers.KSampler
    models = list(folder_paths.get_filename_list("diffusion_models"))
    models.extend("/checkpoints/" + n for n in folder_paths.get_filename_list("checkpoints"))
    try:
        with library(request) as (db, folder):
            return web.json_response({"defaults": DEFAULTS, "samplers": k.SAMPLERS, "schedulers": k.SCHEDULERS,
                                      "models": models, "starters": STARTERS, "starter_info": STARTER_INFO, "folder": str(folder), **contents(db)})
    except (OSError, sqlite3.Error):
        return storage_error()


@routes.post(API + "/profiles")
async def update(request):
    try:
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError("Requête incorrecte.")
        identifier = data.get("id")
        replacement = None if data.get("profile") is None else profile(data["profile"])
        if identifier is None and replacement is None:
            raise ValueError("Aucun profil sélectionné.")
        if identifier is not None and not isinstance(identifier, str):
            raise ValueError("Identifiant incorrect.")
        with library(request) as (db, _):
            state = contents(db)
            records = state["profiles"]
            if identifier is not None and (identifier not in records or records[identifier] != data.get("expected")):
                return conflict(db, "Le profil a changé dans une autre fenêtre. Vérifie la liste actualisée.")
            if replacement is None:
                db.execute("DELETE FROM profiles WHERE id=?", (identifier,))
            else:
                group = replacement.pop("group")
                if group:
                    existing = next((g for g in state["groups"] if g.casefold() == group.casefold()), None)
                    if existing:
                        group = existing
                    elif data.get("import_group") is True:
                        db.execute("INSERT INTO groups VALUES (?)", (group,))
                    else:
                        return conflict(db, "Ce groupe a changé. Choisis son nouveau nom.")
                if any(k != identifier and p["group"] == group and p["name"].casefold() == replacement["name"].casefold()
                       for k, p in records.items()):
                    raise ValueError("Ce groupe contient déjà un profil de ce nom.")
                identifier = identifier or uuid.uuid4().hex
                db.execute("INSERT OR REPLACE INTO profiles(id,data,group_name) VALUES (?,?,?)",
                           (identifier, json.dumps(replacement, ensure_ascii=False), group or None))
            return web.json_response({"id": identifier, **contents(db)})
    except (ValueError, TypeError) as exc:
        return web.json_response({"error": str(exc)}, status=400)
    except (OSError, sqlite3.Error):
        return storage_error()


@routes.post(API + "/groups")
async def update_group(request):
    try:
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError("Requête incorrecte.")
        old = group_name(data["old"]) if data.get("old") is not None else None
        new = group_name(data["name"]) if data.get("name") is not None else None
        if not (old or new):
            raise ValueError("Donne un nom au groupe.")
        with library(request) as (db, _):
            state = contents(db)
            groups = state["groups"]
            if old and old not in groups:
                return conflict(db, "Ce groupe a changé dans une autre fenêtre.")
            if new and any(g != old and g.casefold() == new.casefold() for g in groups):
                raise ValueError("Ce nom de groupe existe déjà.")
            if old is None:
                db.execute("INSERT INTO groups VALUES (?)", (new,))
            elif new is None:
                # Deleting a group can bring two identically named profiles together.
                records = state["profiles"]
                ungrouped = {p["name"].casefold() for p in records.values() if not p["group"]}
                used = ungrouped | {p["name"].casefold() for p in records.values() if p["group"] == old}
                for identifier, p in records.items():
                    if p["group"] == old and p["name"].casefold() in ungrouped:
                        number = 2
                        while True:
                            suffix = f" ({number})"
                            name = p["name"][:120-len(suffix)] + suffix
                            if name.casefold() not in used:
                                break
                            number += 1
                        used.add(name.casefold())
                        p.pop("group")
                        p["name"] = name
                        db.execute("UPDATE profiles SET data=? WHERE id=?", (json.dumps(p, ensure_ascii=False), identifier))
                db.execute("DELETE FROM groups WHERE name=?", (old,))
            else:
                db.execute("UPDATE groups SET name=? WHERE name=?", (new, old))
            return web.json_response(contents(db))
    except (ValueError, TypeError) as exc:
        return web.json_response({"error": str(exc)}, status=400)
    except (OSError, sqlite3.Error):
        return storage_error()

