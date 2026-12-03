import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { createPanel } from "./panel.js";
import { migrateHubOutputs } from "./workflow.js";

const css = document.createElement("link");
css.rel = "stylesheet";
css.href = new URL("./hub.css", import.meta.url).href;
document.head.append(css);

function install(node) {
    const widget = name => node.widgets?.find(w => w.name === name);
    const data = widget("settings_json"), seed = widget("seed");
    const mode = widget("control_after_generate") ?? seed?.linkedWidgets?.[0] ?? node.widgets?.find(w => w.isValueControl);
    if (!data || !seed) return;
    for (const w of [data, seed, mode].filter(Boolean)) {
        w.hidden = true;
        w.computeSize = () => [0, -4];
    }
    const panel = createPanel();
    const dom = node.addDOMWidget("generation_control_panel", "div", panel.root, {
        serialize: false, hideOnZoom: false, getMinHeight: () => 310,
    });
    dom.serialize = false;
    node.properties ??= {};
    node.setSize([Math.max(640,node.size[0]), Math.max(735,node.size[1])]);

    const defaults = JSON.parse(data.options?.default ?? data.value);
    let s = {...defaults}, records = {}, starters = {}, active = "", busy = false, delivered = "", lastModel = "";
    let nativeSeed, nativeMode;
    const modeValue = () => mode?.value ?? "fixed";
    function associatedModel() {
        const index = node.inputs?.findIndex(input => input.name === "model_name") ?? -1;
        const source = index < 0 ? null : node.getInputNode?.(index);
        if (!source) return s.model;
        if (source.type === "CheckpointDiscoveryHub") {
            const selection = source.widgets?.find(w => w.name === "selection_data");
            if (selection?.value) return JSON.parse(selection.value).ckpt || s.model;
        }
        return source.widgets?.find(w => ["ckpt_name","unet_name"].includes(w.name))?.value || lastModel || s.model;
    }
    const snapshot = name => ({version:1, name, group:panel.group.value, settings:{...s,model:associatedModel()}, seed:seed.value, seed_mode:modeValue()});
    const selected = () => records[active] ?? starters[active];
    function refresh() {
        const p = selected();
        const dirty = Boolean(p && (Object.keys(defaults).some(k => (p.settings[k] ?? defaults[k]) !== s[k]) ||
            (p.group ?? "") !== panel.group.value || p.seed_mode !== modeValue() || (modeValue() === "fixed" && p.seed !== seed.value)));
        nativeSeed = seed.value; nativeMode = modeValue();
        panel.values({...s,seed:nativeSeed,seed_mode:nativeMode},active,dirty,Boolean(records[active]),starters[active]?.info);
        const previewPrompt = (prefix,prompt) => {
            if (!prefix) return prompt;
            const present = new Set(prompt.split(",").map(tag => tag.trim().toLowerCase()));
            const tags = [];
            for (const raw of prefix.split(",")) {
                const tag = raw.trim(), key = tag.toLowerCase();
                if (tag && !present.has(key)) { tags.push(tag); present.add(key); }
            }
            return [...tags,prompt].filter(Boolean).join(", ");
        };
        const positive = previewPrompt(s.positive_prefix,s.positive), negative = previewPrompt(s.negative_prefix,s.negative);
        const local = [positive,negative && "Negative prompt: " + negative,
            ["Steps: " + s.steps, "Sampler: " + s.sampler, "Schedule type: " + s.scheduler,
                "CFG scale: " + s.cfg, "Seed: " + nativeSeed, "Size: " + s.width + "x" + s.height,
                "Denoising strength: " + s.denoise, s.model && "Model: " + s.model,
                s.use_guidance && "Distilled CFG Scale: " + s.guidance,
                s.use_shift && "Shift: " + s.shift,s.use_clip_skip && "Clip skip: " + s.clip_skip].filter(Boolean).join(", ")].filter(Boolean).join("\n");
        panel.preview(delivered || local, delivered ? "Dernière exécution du Hub" : "Aperçu local. Les entrées reliées et les identifiants des ressources seront résolus à l’exécution.");
    }
    function persist() {
        data.value = JSON.stringify(s);
        node.properties.gch_profile_id = active;
        delivered = "";
        refresh();
        node.setDirtyCanvas?.(true,true);
        node.graph?.change?.();
    }
    function restore() {
        try {
            s = {...defaults,...JSON.parse(data.value)};
            active = node.properties?.gch_profile_id ?? "";
            delivered = "";
            lastModel = "";
            panel.name.value = selected()?.name ?? "";
            panel.group.value = selected()?.group ?? "";
            refresh();
        } catch { panel.status("Réglages illisibles dans ce workflow.",true); }
    }
    function choose(id) {
        const p = records[id] ?? starters[id];
        active = p ? id : "";
        if (p) {
            s = {...defaults,...p.settings};
            seed.value = p.seed;
            if (mode) mode.value = p.seed_mode;
        }
        panel.name.value = p?.name ?? "";
        panel.group.value = p?.group ?? "";
        panel.closeConfirm();
        persist();
        panel.status(p ? "Profil appliqué." : "Réglages libres.");
    }
    function onRecords(list) {
        records = list.profiles;
        if (active && !selected()) { active = ""; node.properties.gch_profile_id = ""; }
        panel.profiles(records,starters,list.groups ?? []);
        refresh();
    }
    async function catalog() {
        const res = await api.fetchApi("/generation-control-hub/catalog");
        if (!res.ok) throw Error((await res.json().catch(()=>({}))).error ?? "Catalogue indisponible. Actualise la liste après le redémarrage de ComfyUI.");
        const list = await res.json();
        if (!list.starter_info) throw Error("Redémarre ComfyUI pour charger les préréglages officiels.");
        starters = Object.fromEntries(Object.entries(list.starter_info).map(([name,info]) => [
            "starter:" + name,{version:1,name:info.label,info,settings:{...list.defaults,...list.starters[name]},seed:0,seed_mode:"fixed"},
        ]));
        panel.catalog(list);
        onRecords(list);
        panel.name.value = selected()?.name ?? "";
        panel.group.value = selected()?.group ?? "";
        refresh();
    }
    async function writeLibrary(endpoint, payload) {
        const res = await api.fetchApi("/generation-control-hub/"+endpoint, {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify(payload),
        });
        const reply = await res.json();
        if (!res.ok) {
            if (reply.profiles) onRecords(reply);
            throw Error(reply.error ?? "Impossible d’enregistrer le profil.");
        }
        onRecords(reply);
        return reply.id;
    }
    const update = (id,profile,importGroup=false) => writeLibrary("profiles",{id,expected:records[id],profile,import_group:importGroup});
    const run = async action => {
        if (busy) return;
        busy = true;
        try { await action(); } catch (e) { panel.status(e.message || "Opération impossible.", true); }
        finally { busy = false; }
    };
    panel.hooks.refresh = refresh;
    panel.hooks.choose = id => { if (!busy) choose(id); };
    panel.hooks.change = (key,value) => {
        if (key === "seed") seed.value = value;
        else if (key === "seed_mode" && mode) mode.value = value;
        else if (Object.hasOwn(s,key)) s[key] = value;
        persist();
    };
    panel.hooks.patch = values => { Object.assign(s,values); persist(); };
    panel.hooks.swap = () => panel.hooks.patch({width:s.height,height:s.width});
    panel.hooks.groupAction = action => run(async () => {
        const old = action === "new" ? null : panel.group.value;
        const name = action === "delete" ? null : panel.groupName.value.trim();
        if (name === "") {panel.groupName.focus(); throw Error("Donne un nom au groupe.");}
        const editingStoredName = panel.name.value === selected()?.name;
        await writeLibrary("groups",{old,name});
        if (editingStoredName) panel.name.value = selected()?.name ?? "";
        panel.group.value = name ?? "";
        panel.groupName.value = "";
        refresh();
        panel.status(action === "new" ? "Groupe créé et sélectionné pour le profil." : action === "delete" ? "Groupe supprimé. Ses profils sont dans « Sans groupe »." : "Groupe renommé.");
    });
    panel.hooks.action = action => run(async () => {
        const p = selected(), id = active;
        let name = panel.name.value.trim();
        if (action === "refresh") { await catalog(); panel.status("Liste actualisée."); return; }
        if (action === "match") {
            const model = associatedModel();
            const normalize = value => String(value || "").replaceAll("\\","/").replace(/^\/checkpoints\//i,"").toLowerCase();
            const match = Object.keys(records).filter(k => model && normalize(records[k].settings.model) === normalize(model));
            if (match.length === 1) choose(match[0]);
            else panel.status(match.length ? "Plusieurs profils correspondent. Choisis leur nom dans la liste." : "Aucun profil personnel associé à ce modèle.");
            return;
        }
        if (action === "export") {
            const out = snapshot(name || p?.name || "Mon profil");
            const url = URL.createObjectURL(new Blob([JSON.stringify(out,null,2)],{type:"application/json"}));
            const a = document.createElement("a"); a.href = url; a.download = out.name.replace(/[\\/:*?"<>|]/g,"_") + ".json";
            a.click(); setTimeout(() => URL.revokeObjectURL(url),1000); panel.status("Profil exporté."); return;
        }
        if (action === "delete") { panel.confirmDelete(p.name); return; }
        if (action === "confirmDelete") {
            await update(id,null); choose(""); panel.status("Profil supprimé. Les réglages restent disponibles."); return;
        }
        if (action === "save" && !records[id]) {
            panel.show("Profils"); panel.name.focus(); panel.name.select();
            panel.status("Donne un nom au profil, puis choisis « Créer avec ces réglages »."); return;
        }
        if (action === "rename") {
            await update(id,{...p,name}); panel.status("Profil renommé."); return;
        }
        if (action === "save") name = p.name;
        if (action === "duplicate" && (!name || name === p?.name)) {
            const base = (name || p?.name || "Mon profil") + " (copie";
            name = base + ")";
            for (let i=2; Object.values(records).some(r => r.name === name && r.group === panel.group.value); i++) name = base + " " + i + ")";
        }
        if (!name) { panel.name.focus(); throw Error("Donne un nom au profil."); }
        const next = snapshot(name);
        const saved = await update(action === "save" ? id : null,next);
        s.model = next.settings.model;
        active = saved; panel.name.value = name; persist();
        panel.status(action === "duplicate" ? "Profil dupliqué." : "Profil enregistré.");
    });
    panel.hooks.importFile = f => run(async () => {
        const imported = JSON.parse(await f.text());
        const id = await update(null,imported,true); choose(id); panel.status("Profil importé et appliqué.");
    });
    panel.hooks.copy = text => run(async () => {
        await navigator.clipboard.writeText(text); panel.status("Paramètres copiés.");
    });
    const configure = node.onConfigure;
    node.onConfigure = function(...args) { const result = configure?.apply(this,args); restore(); return result; };
    const draw = node.onDrawForeground;
    node.onDrawForeground = function(...args) {
        const result = draw?.apply(this,args);
        if (nativeSeed !== seed.value || nativeMode !== modeValue()) refresh();
        return result;
    };
    const executed = node.onExecuted;
    node.onExecuted = function(message,...args) {
        const result = executed?.call(this,message,...args);
        delivered = message?.parameters?.[0] ?? ""; lastModel = message?.model_used?.[0] ?? ""; refresh();
        return result;
    };
    restore();
    run(catalog);
}

app.registerExtension({
    name:"Lightx02.GenerationControlHub",
    beforeConfigureGraph: migrateHubOutputs,
    beforeRegisterNodeDef(nodeType,nodeData) {
        if (nodeData.name !== "Lightx02GenerationControlHub") return;
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function(...args) {
            const result = created?.apply(this,args); install(this); return result;
        };
    },
});

