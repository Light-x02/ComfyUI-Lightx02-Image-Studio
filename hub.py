import json

import comfy.samplers
from comfy_api.latest import io

from .metadata import build_metadata
from .settings import DEFAULTS, SEED_MAX, compact, settings

GenerationPipe = io.Custom("LIGHTX02_GENERATION_PIPE")


def prepend_tags(prompt, prefix):
    if not prefix:
        return prompt
    present = {tag.strip().casefold() for tag in prompt.split(",")}
    missing = []
    for tag in prefix.split(","):
        tag = tag.strip()
        if tag and tag.casefold() not in present:
            missing.append(tag)
            present.add(tag.casefold())
    if prompt:
        missing.append(prompt)
    return ", ".join(missing)


class SamplerChoice(io.Combo.Output):
    # KSampler advertises these ports as lists of choices in its node schema.
    @property
    def io_type(self):
        return self.options


class GenerationControlHub(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="Lightx02GenerationControlHub", display_name="Generation Control Hub", has_intermediate_output=True,
            category="Lightx02/Image Studio", search_aliases=["centre de contrôle", "profils", "civitai metadata"],
            description="Réglages et profils de génération. Relier generation_pipe à Generation Control Unpack.",
            inputs=[
                io.String.Input("settings_json", default=compact(DEFAULTS), socketless=True),
                io.Int.Input("seed", default=0, min=0, max=SEED_MAX, control_after_generate=io.ControlAfterGenerate.fixed, socketless=True),
                io.String.Input("model_name", optional=True, force_input=True, display_name="modèle"),
                io.String.Input("positive_text", optional=True, force_input=True, display_name="prompt positif"),
                io.String.Input("negative_text", optional=True, force_input=True, display_name="prompt négatif"),
                io.String.Input("lora_resources", optional=True, force_input=True, display_name="LoRA utilisées"),
            ],
            hidden=[io.Hidden.prompt, io.Hidden.extra_pnginfo],
            outputs=[GenerationPipe.Output(display_name="generation_pipe")])

    @classmethod
    def execute(cls, settings_json, seed, model_name=None, positive_text=None, negative_text=None, lora_resources=None):
        s = settings(json.loads(settings_json))
        for key, available in (("sampler", comfy.samplers.KSampler.SAMPLERS), ("scheduler", comfy.samplers.KSampler.SCHEDULERS)):
            if s[key] not in available:
                raise ValueError(f"{key} indisponible sur cette installation : {s[key]}")
        positive = prepend_tags(s["positive"] if positive_text is None else positive_text, s["positive_prefix"])
        negative = prepend_tags(s["negative"] if negative_text is None else negative_text, s["negative_prefix"])
        model = s["model"] if model_name is None else model_name
        metadata = build_metadata(s, seed, model, positive, negative, s["loras"] if lora_resources is None else lora_resources)
        if s["embed_workflow"]:
            if cls.hidden.prompt:
                metadata["prompt"] = metadata.prompt = cls.hidden.prompt
            if cls.hidden.extra_pnginfo and "workflow" in cls.hidden.extra_pnginfo:
                metadata["workflow"] = metadata.workflow = cls.hidden.extra_pnginfo["workflow"]
        generation_pipe = (s["steps"], s["cfg"], s["sampler"], s["scheduler"], seed, s["denoise"],
                           s["width"], s["height"], s["batch_size"], s["guidance"], s["shift"], -s["clip_skip"],
                           positive, negative, metadata, metadata.a111_params,
                           s["use_guidance"], s["use_shift"], s["use_clip_skip"])
        return io.NodeOutput(generation_pipe, ui={"parameters": [metadata.a111_params], "model_used": [model]})


class GenerationControlUnpack(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        k = comfy.samplers.KSampler
        return io.Schema(
            node_id="Lightx02GenerationControlUnpack", display_name="Generation Control Unpack",
            category="Lightx02/Image Studio", search_aliases=["décompresser", "réglages du Hub"],
            description="Distribue les réglages, les prompts et les métadonnées du Generation Control Hub.",
            inputs=[GenerationPipe.Input("generation_pipe")],
            outputs=[
                io.Int.Output(display_name="steps"), io.Float.Output(display_name="cfg"),
                SamplerChoice(display_name="sampler_name", options=k.SAMPLERS),
                SamplerChoice(display_name="scheduler", options=k.SCHEDULERS),
                io.Int.Output(display_name="seed"), io.Float.Output(display_name="denoise"),
                io.Int.Output(display_name="width"), io.Int.Output(display_name="height"), io.Int.Output(display_name="batch_size"),
                io.Float.Output(display_name="guidance"), io.Float.Output(display_name="shift"),
                io.Int.Output(display_name="stop_at_clip_layer", tooltip="Valeur négative pour CLIP Set Last Layer."),
                io.String.Output(display_name="positive"), io.String.Output(display_name="negative"),
                io.Custom("METADATA").Output(display_name="METADATA"), io.String.Output(display_name="parameters"),
                io.Boolean.Output(display_name="use_guidance"), io.Boolean.Output(display_name="use_shift"),
                io.Boolean.Output(display_name="use_clip_skip"),
            ])

    @classmethod
    def execute(cls, generation_pipe):
        return io.NodeOutput(*generation_pipe)

