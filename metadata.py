import json
import math
import re
from dataclasses import dataclass
from pathlib import Path, PureWindowsPath

import folder_paths

from .settings import compact

A1111_SAMPLERS = {
    "euler": "Euler", "euler_ancestral": "Euler a", "heun": "Heun",
    "dpmpp_2m": "DPM++ 2M", "dpmpp_sde": "DPM++ SDE", "dpmpp_2m_sde": "DPM++ 2M SDE",
    "dpmpp_3m_sde": "DPM++ 3M SDE", "dpmpp_2s_ancestral": "DPM++ 2S a",
    "lcm": "LCM", "uni_pc": "UniPC", "ddim": "DDIM", "lms": "LMS",
}


def local_resource(name, categories):
    # Discovery Hub distinguishes checkpoints from separate diffusion weights.
    name = name.replace("\\", "/")
    if name.startswith("/checkpoints/") and "checkpoints" in categories:
        categories, name = ("checkpoints",), name[len("/checkpoints/"):]
    if not name or PureWindowsPath(name).drive or ":" in name or "\x00" in name or any(p in (".", "..", "") for p in name.split("/")):
        return {}
    for category in categories:
        allowed = folder_paths.folder_names_and_paths.get(category)
        if not allowed or Path(name).suffix.lower() not in allowed[1]:
            continue
        file = folder_paths.get_full_path(category, name)
        if not file:
            continue
        roots = [Path(p).resolve() for p in folder_paths.get_folder_paths(category)]
        weights = Path(file).resolve()
        sidecar = weights.with_suffix(".metadata.json").resolve()
        if not any(weights.is_relative_to(r) and sidecar.is_relative_to(r) for r in roots):
            continue
        try:
            if sidecar.stat().st_size > 16 * 1024 * 1024:
                return {}
            data = json.loads(sidecar.read_text("utf-8-sig"))
            size = weights.stat().st_size
        except (OSError, UnicodeError, ValueError):
            return {}
        if not isinstance(data, dict) or data.get("size") not in (None, size):
            return {}
        civitai = data.get("civitai")
        return {"hash": data.get("sha256"), "modelVersionId": civitai.get("id") if isinstance(civitai, dict) else None}
    return {}


def lora_list(text):
    if not text.strip():
        return []
    if text.lstrip().startswith("["):
        rows = json.loads(text)
        if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
            raise ValueError("Les LoRA doivent former une liste JSON d’objets.")
    else:
        rows = []
        for line in text.splitlines():
            if not line.strip():
                continue
            parts = [part.strip() for part in line.strip().rstrip(",").rsplit(":", 2)]
            if len(parts) != 3:
                raise ValueError("LoRA attendue au format nom:hash:poids ou en liste JSON.")
            rows.append(dict(zip(("name", "hash", "weight"), parts)))
    for row in rows:
        if not isinstance(row.get("name"), str) or not row["name"].strip():
            raise ValueError("Chaque LoRA doit avoir un nom.")
        weight = float(row.get("weight", 1))
        if not math.isfinite(weight):
            raise ValueError("Poids LoRA non valide.")
        row["weight"] = weight
    return rows


def param(name):
    return json.dumps(name, ensure_ascii=False) if any(c in name for c in ',:"\r\n') else name


@dataclass(eq=False)
class ImageMetadata(dict):
    """Image Saver can edit fields with dataclasses.replace. Lightx02 reads PNG chunks."""
    modelname: str
    positive: str
    negative: str
    width: int
    height: int
    seed: int
    steps: int
    cfg: float
    denoise: float
    sampler_name: str
    scheduler_name: str
    clip_skip: int
    a111_params: str
    final_hashes: str
    generation_control_hub: str
    custom: str = ""
    prompt: dict | None = None
    workflow: dict | None = None

    def __post_init__(self):
        self.update(parameters=self.a111_params, generation_control_hub=self.generation_control_hub)
        if self.prompt is not None:
            self["prompt"] = self.prompt
        if self.workflow is not None:
            self["workflow"] = self.workflow


def build_metadata(s, seed, model, positive, negative, loras):
    hashes, resources, declared = {}, [], []
    def add_resource(kind, name, data, weight=None):
        label = PureWindowsPath(name).name
        if Path(label).suffix.lower() in (".safetensors", ".gguf", ".ckpt", ".sft", ".pt", ".bin"):
            label = label.rsplit(".", 1)[0]
        record = {"type": kind, "name": label}
        digest = data.get("hash")
        if isinstance(digest, str) and re.fullmatch(r"[0-9a-fA-F]{10,64}", digest):
            record["hash"] = digest[:10].lower()
            hashes["model" if kind == "checkpoint" else "lora:" + label] = record["hash"]
        if weight is not None:
            record["weight"] = weight
        version = data.get("modelVersionId")
        if type(version) is int and version > 0:
            record["modelVersionId"] = version
            resources.append({k: v for k, v in record.items() if k in ("type", "modelVersionId", "weight")})
        declared.append(record)
        return label

    model_label = add_resource("checkpoint", model, local_resource(model, ("diffusion_models", "checkpoints"))) if model else ""
    for item in lora_list(loras):
        if item["weight"] == 0:
            continue
        data = local_resource(item["name"], ("loras",))
        data.update({k:v for k,v in item.items() if v not in (None, "", "UNKNOWN")})
        add_resource("lora", item["name"], data, item["weight"])
    sampler = A1111_SAMPLERS.get(s["sampler"], s["sampler"])
    fields = [f"Steps: {s['steps']}", f"Sampler: {param(sampler)}", f"Schedule type: {param(s['scheduler'])}",
              f"CFG scale: {s['cfg']:g}", f"Seed: {seed}", f"Size: {s['width']}x{s['height']}"]
    if model_label:
        fields.append("Model: " + param(model_label))
    if "model" in hashes:
        fields.append("Model hash: " + hashes["model"])
    fields.append(f"Denoising strength: {s['denoise']:g}")
    if s["use_clip_skip"]:
        fields.append(f"Clip skip: {s['clip_skip']}")
    if s["use_guidance"]:
        fields.append(f"Distilled CFG Scale: {s['guidance']:g}")
    if s["use_shift"]:
        fields.append(f"Shift: {s['shift']:g}")
    if hashes:
        fields.append("Hashes: " + compact(hashes))
    if resources:
        fields.append("Civitai resources: " + compact(resources))
    fields.append("Version: ComfyUI")
    params = positive + ("\nNegative prompt: " + negative if negative else "") + "\n" + ", ".join(fields)
    details = compact({
        "version": 1, "generation_size": [s["width"], s["height"]], "batch_size": s["batch_size"],
        "seed": seed, "resources": declared,
    })
    final_hashes = ",".join(r["name"] + ":" + r["hash"] + (":" + str(r["weight"]) if "weight" in r else "")
                            for r in declared if "hash" in r)
    return ImageMetadata(modelname=model_label, positive=positive, negative=negative, width=s["width"], height=s["height"],
                         seed=seed, steps=s["steps"], cfg=s["cfg"], denoise=s["denoise"], sampler_name=s["sampler"],
                         scheduler_name=s["scheduler"], clip_skip=s["clip_skip"] if s["use_clip_skip"] else 0,
                         a111_params=params, final_hashes=final_hashes, generation_control_hub=details)

