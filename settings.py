import json
import math

DEFAULTS = {
    "steps": 24, "cfg": 5.0, "sampler": "euler", "scheduler": "normal",
    "denoise": 1.0, "width": 1024, "height": 1024, "batch_size": 1, "format_profile": "",
    "guidance": 3.5, "shift": 3.0, "clip_skip": 2,
    "use_guidance": False, "use_shift": False, "use_clip_skip": False,
    "positive": "", "negative": "", "positive_prefix": "", "negative_prefix": "",
    "model": "", "loras": "", "embed_workflow": False,
}
SEED_MAX = (1 << 53) - 1


def settings(value):
    if not isinstance(value, dict):
        raise ValueError("Réglages JSON non valides.")
    result = DEFAULTS.copy()
    for key, default in DEFAULTS.items():
        v = value.get(key, default)
        if isinstance(default, float):
            valid = type(v) in (int, float) and math.isfinite(v)
        else:
            valid = type(v) is type(default)
        if not valid:
            raise ValueError(f"Valeur incorrecte pour {key}.")
        result[key] = v
    for key in ("steps", "width", "height", "batch_size", "clip_skip"):
        if result[key] < 1:
            raise ValueError(f"{key} doit être supérieur à zéro.")
    if not 0 <= result["denoise"] <= 1:
        raise ValueError("Denoise doit être compris entre 0 et 1.")
    return result


def group_name(value, *, optional=False):
    if not isinstance(value, str) or len(value.strip()) > 120 or (not optional and not value.strip()):
        raise ValueError("Le nom du groupe doit contenir entre 1 et 120 caractères.")
    return value.strip()


def profile(data):
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("settings"), dict):
        raise ValueError("Ce fichier doit contenir un profil Generation Control Hub de version 1.")
    name = data.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
        raise ValueError("Le nom du profil doit contenir entre 1 et 120 caractères.")
    seed, mode = data.get("seed", 0), data.get("seed_mode", "fixed")
    if type(seed) is not int or not 0 <= seed <= SEED_MAX or mode not in ("fixed", "increment", "decrement", "randomize"):
        raise ValueError("Graine ou mode de graine incorrect.")
    return dict(version=1, name=name.strip(), group=group_name(data.get("group", ""), optional=True),
                settings=settings(data["settings"]), seed=seed, seed_mode=mode)


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)

