from comfy_api.latest import ComfyExtension

from .hub import GenerationControlHub, GenerationControlUnpack
from . import profiles

WEB_DIRECTORY = "./js"


class GenerationControlExtension(ComfyExtension):
    async def get_node_list(self):
        return [GenerationControlHub, GenerationControlUnpack]


async def comfy_entrypoint():
    return GenerationControlExtension()

