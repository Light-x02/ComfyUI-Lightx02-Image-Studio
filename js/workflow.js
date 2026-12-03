const hubType = "Lightx02GenerationControlHub";
const unpackType = "Lightx02GenerationControlUnpack";
const pipeType = "LIGHTX02_GENERATION_PIPE";

function unpackPosition(hub, nodes) {
    const x = hub.pos[0] + hub.size[0] + 45;
    let y = hub.pos[1];
    for (const n of [...nodes].sort((a, b) => a.pos[1] - b.pos[1])) {
        const bottom = n.pos[1] + (n.flags?.collapsed ? 0 : n.size[1]);
        if (n.pos[0] < x + 320 && n.pos[0] + n.size[0] > x - 30 &&
            n.pos[1] < y + 465 && bottom > y - 45) y = bottom + 65;
    }
    return [x, y];
}

export function migrateHubOutputs(workflow) {
    const graphs = [workflow, ...(workflow.definitions?.subgraphs ?? [])];
    const isLegacy = n => n.type === hubType && n.outputs?.length > 1;
    if (!graphs.some(g => g.nodes?.some(isLegacy))) return;
    let nextNode = 0, nextLink = 0;
    for (const g of graphs) {
        nextNode = Math.max(nextNode, g.last_node_id ?? 0, g.state?.lastNodeId ?? 0);
        nextLink = Math.max(nextLink, g.last_link_id ?? 0, g.state?.lastLinkId ?? 0);
        for (const n of g.nodes ?? []) nextNode = Math.max(nextNode, Number(n.id) || 0);
        for (const l of g.links ?? []) nextLink = Math.max(nextLink, l.id ?? l[0]);
    }
    for (const g of graphs) {
        const hubs = (g.nodes ?? []).filter(isLegacy);
        if (!hubs.length) continue;
        for (const hub of hubs) {
            const outputs = hub.outputs;
            const pipe = {name:"generation_pipe", type:pipeType, links:[]};
            const outgoing = (g.links ?? []).filter(l => (l.origin_id ?? l[1]) === hub.id);
            hub.outputs = [pipe];
            if (!outgoing.length) continue;

            const unpackId = ++nextNode, linkId = ++nextLink;
            for (const link of outgoing) {
                if (Array.isArray(link)) link[1] = unpackId;
                else link.origin_id = unpackId;
            }
            if (outputs.length === 16) {
                for (const name of ["use_guidance", "use_shift", "use_clip_skip"])
                    outputs.push({name, type:"BOOLEAN", links:[]});
            }
            pipe.links.push(linkId);
            g.links.push(Array.isArray(outgoing[0]) ? [linkId, hub.id, 0, unpackId, 0, pipeType] :
                {id:linkId, origin_id:hub.id, origin_slot:0, target_id:unpackId, target_slot:0, type:pipeType});
            g.nodes.push({
                id:unpackId, type:unpackType, pos:unpackPosition(hub, g.nodes), size:[295, 415],
                flags:{}, order:(hub.order ?? 0) + 1, mode:0, inputs:[{name:"generation_pipe", type:pipeType, link:linkId}],
                outputs, properties:{"Node name for S&R":unpackType}, widgets_values:[],
                color:hub.color, bgcolor:hub.bgcolor,
            });
        }
        if (g.state) Object.assign(g.state, {lastNodeId:nextNode, lastLinkId:nextLink});
    }
    if ("last_node_id" in workflow) workflow.last_node_id = nextNode;
    if ("last_link_id" in workflow) workflow.last_link_id = nextLink;
    if (workflow.state) Object.assign(workflow.state, {lastNodeId:nextNode, lastLinkId:nextLink});
}
