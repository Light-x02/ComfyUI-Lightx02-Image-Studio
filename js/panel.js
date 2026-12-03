import { resolutionProfiles } from "./resolutions.js";

function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
}
function button(text, fn, cls) {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
}
function options(select, list) {
    select.replaceChildren(...list.map(([value, name]) => new Option(name, value)));
}
function resolutionOptions(select, labels) {
    const sizes = new Map();
    for (const label of labels) {
        const [size, ratio] = label.split(" (");
        const [width, height] = size.split("x").map(Number);
        sizes.set(size, {size, width, height, ratio: ratio.slice(0, -1).trim().replace(".", ",")});
    }
    const groups = new Map(["Portrait", "Carré", "Paysage"].map(title => {
        const group = el("optgroup");
        group.label = title;
        return [title, group];
    }));
    for (const {size, width, height, ratio} of [...sizes.values()].sort((a,b) => a.width/a.height - b.width/b.height || a.width-b.width)) {
        const group = groups.get(width === height ? "Carré" : width < height ? "Portrait" : "Paysage");
        group.append(new Option(`${width} × ${height} · ${ratio}`, size));
    }
    const custom = new Option("Dimensions personnalisées", "");
    custom.disabled = true;
    select.replaceChildren(custom, ...[...groups.values()].filter(g => g.children.length));
}
const uid = () => "gch-" + Math.random().toString(36).slice(2, 10);

function profilePicker(picker, choose) {
    const label = picker.querySelector("summary");
    const menu = el("div", "gch-picker-menu");
    picker.append(menu);
    const items = new Map();
    const accordion = uid();
    let current;
    function entry(parent, id, name, caption) {
        const row = button(name, () => {
            choose(id);
            picker.open = false;
            label.focus();
        }, "gch-profile-option");
        parent.append(row);
        items.set(id, {row, caption});
    }
    picker.addEventListener("keydown", e => {
        if (e.key === "Escape" && picker.open) { e.preventDefault(); picker.open = false; label.focus(); }
    });
    picker.addEventListener("focusout", e => {
        if (!picker.contains(e.relatedTarget)) picker.open = false;
    });
    return {
        render(records, starters, groups) {
            const expanded = new Set([...menu.querySelectorAll("details[open]")].map(s => s.dataset.key));
            items.clear(); menu.replaceChildren(); current = undefined;
            entry(menu, "", "Réglages libres", "Réglages libres");
            const buckets = new Map(groups.map(g => [g, []]));
            buckets.set("", []);
            for (const pair of Object.entries(records)) (buckets.get(pair[1].group) ?? buckets.get("")).push(pair);
            function heading(parent, key, title, count, accordionName) {
                const list = el("details", "gch-profile-group"), summary = el("summary");
                list.name = accordionName; list.dataset.key = key; list.open = expanded.has(key);
                summary.append(el("span", null, title), el("small", null, String(count)));
                list.append(summary); parent.append(list);
                return list;
            }
            function section(parent, key, title, profiles, accordionName) {
                if (!profiles.length && key === "user:") return;
                const list = heading(parent, key, title, profiles.length, accordionName);
                if (!profiles.length) list.append(el("p","gch-hint","Aucun profil dans ce groupe."));
                profiles.sort((a,b) => a[1].name.localeCompare(b[1].name));
                for (const [id,p] of profiles) entry(list, id, p.name, p.group ? p.group + " / " + p.name : p.name);
            }
            for (const [group, profiles] of buckets) section(menu,"user:" + group,group || "Sans groupe",profiles,accordion);
            const published = Object.entries(starters);
            for (const [medium, label] of [["image", "Image"], ["video", "Vidéo"]]) {
                const profiles = published.filter(([,p]) => (p.info.medium ?? "image") === medium);
                if (!profiles.length) continue;
                const families = new Map();
                for (const pair of profiles) {
                    const family = pair[1].info.family;
                    if (!families.has(family)) families.set(family, []);
                    families.get(family).push(pair);
                }
                const key = "official:" + medium;
                const official = heading(menu,key,"Préréglages officiels · " + label,profiles.length,accordion);
                for (const [family, entries] of families) section(official,key+":"+family,family,entries,accordion+"-"+medium);
            }
        },
        select(id) {
            if (id === current) return;
            items.get(current)?.row.removeAttribute("aria-current");
            const item = items.get(id);
            item?.row.setAttribute("aria-current", "true");
            label.textContent = item?.caption ?? "Réglages libres";
            label.setAttribute("aria-label","Profil actif · "+label.textContent);
            current = id;
        },
    };
}

export function createPanel() {
    const root = el("div", "gch-host");
    const id = uid();
    root.innerHTML = '<div class="gch-shell"><header class="gch-top"><div class="gch-brand"><span class="gch-mark" aria-hidden="true"><i></i><i></i><i></i></span><strong>Generation Control Hub</strong></div><span class="gch-profile-state"></span></header><div class="gch-profilebar"><span class="gch-label">Profil actif</span><details class="gch-picker"><summary>Réglages libres</summary></details><button type="button" class="gch-save">Enregistrer</button></div><nav role="tablist" aria-label="Centre de contrôle"></nav><main></main><footer role="status" aria-live="polite"></footer></div>';
    const get = s => root.querySelector(s);
    const nav = get("nav"), main = get("main"), status = get("footer");
    const views = {}, tabs = {}, controls = new Map();
    const hooks = {};
    const picker = get(".gch-picker"), profileList = profilePicker(picker, id => hooks.choose?.(id));
    root.addEventListener("pointerdown", e => { if (!picker.contains(e.target)) picker.open = false; });
    let selectedTab;
    const show = key => {
        selectedTab = key;
        for (const [k,v] of Object.entries(views)) {
            v.hidden = k !== key;
            tabs[k].setAttribute("aria-selected", k === key);
            tabs[k].tabIndex = k === key ? 0 : -1;
        }
    };
    for (const key of ["Génération", "Profils", "Métadonnées"]) {
        const tab = button(key, () => show(key)); tab.setAttribute("role", "tab");
        const pane = el("div", "gch-pane"); pane.setAttribute("role","tabpanel");
        tab.id=id+"-t"+Object.keys(tabs).length; pane.id=tab.id+"-p";
        tab.setAttribute("aria-controls",pane.id); pane.setAttribute("aria-labelledby",tab.id);
        tabs[key]=tab; views[key]=pane; nav.append(tab); main.append(pane);
    }
    nav.addEventListener("keydown", e => {
        if (!["ArrowRight","ArrowLeft","Home","End"].includes(e.key)) return;
        const keys=Object.keys(tabs), i=keys.indexOf(selectedTab);
        const k=keys[e.key==="Home"?0:e.key==="End"?keys.length-1:(i+(e.key==="ArrowRight"?1:-1)+keys.length)%keys.length];
        e.preventDefault(); show(k); tabs[k].focus();
    });
    function card(parent, heading) {
        const s=el("section","gch-card"); s.append(el("h3",null,heading)); parent.append(s); return s;
    }
    function field(parent, title, input) {
        const wrap=el("label","gch-field"); wrap.append(el("span","gch-label",title),input); parent.append(wrap); return input;
    }
    function bind(input,key,read,evt="change") {
        input.addEventListener(evt,()=>{ if ((input.type==="number" && input.value==="") || !input.validity.valid) return; hooks.change?.(key,read()); });
        controls.set(key,input);
    }
    function select(parent,key,title,entries) {
        const n=field(parent,title,el("select")); options(n,entries); bind(n,key,()=>n.value); return n;
    }
    function numeric(parent,key,title,{min,max,step=1,slide,integer=false}) {
        const row=el("div","gch-number"), label=el("label","gch-label",title), num=el("input");
        num.type="number"; num.id=id+"-"+key; label.htmlFor=num.id; num.min=min; num.step=integer?"1":"any"; if(max!=null)num.max=max;
        row.append(label,num); parent.append(row);
        let range;
        if(slide!=null) {
            range=el("input","gch-range"); range.type="range"; range.min=min; range.max=slide; range.step=step;
            range.setAttribute("aria-label",title); row.append(range);
            range.addEventListener("input",()=>hooks.change?.(key,Number(range.value)));
        }
        bind(num,key,()=>Number(num.value));
        num.addEventListener("blur",()=>{if(!num.value || !num.validity.valid)hooks.refresh?.()});
        return {num,range,slide,min};
    }
    const nums={};
    const gen=views["Génération"], layout=el("div","gch-layout"); gen.append(layout);
    const sampling=card(layout,"Échantillonnage");
    nums.steps=numeric(sampling,"steps","Étapes",{min:1,slide:80,integer:true});
    nums.cfg=numeric(sampling,"cfg","CFG",{min:0,slide:20,step:0.1});
    nums.denoise=numeric(sampling,"denoise","Denoise",{min:0,max:1,slide:1,step:0.01});
    const sam=select(sampling,"sampler","Sampler",[]), sched=select(sampling,"scheduler","Scheduler",[]);
    const reference=el("p","gch-hint gch-reference"), referenceNote=el("span"), referenceLink=el("a",null,"Référence du préréglage");
    referenceLink.target="_blank"; referenceLink.rel="noopener noreferrer";
    reference.append(referenceNote,referenceLink); reference.hidden=true;
    let displayedReference;
    nums.seed=numeric(sampling,"seed","Graine",{min:0,max:Number.MAX_SAFE_INTEGER,integer:true});
    select(sampling,"seed_mode","Mode de graine",[["fixed","Fixe"],["randomize","Aléatoire"],["increment","Incrémenter"],["decrement","Décrémenter"]]);
    sampling.append(reference);
    const image=card(layout,"Format de l’image");
    const family=field(image,"Profil de résolution",el("select"));
    const fmt=field(image,"Résolution",el("select"));
    let displayedFamily;
    options(family, [["","Tous les formats"], ...Object.keys(resolutionProfiles).map(key =>
        [key, key.replace("Z-image", "Z-Image")])]);
    family.addEventListener("change", () => hooks.patch?.({format_profile: family.value}));
    fmt.addEventListener("change", () => {
        const [width, height] = fmt.value.split("x").map(Number);
        hooks.patch?.({width, height});
    });
    const dims=el("div","gch-dims");image.append(dims);
    nums.width=numeric(dims,"width","Largeur · px",{min:1,integer:true});
    nums.height=numeric(dims,"height","Hauteur · px",{min:1,integer:true});
    const flip=button("⇄  Inverser les dimensions",()=>hooks.swap?.(),"gch-link");image.append(flip);
    nums.batch_size=numeric(image,"batch_size","Images par lot",{min:1,integer:true});
    function fold(title) {
        const d=el("details","gch-fold"); d.append(el("summary",null,title));gen.append(d);return d;
    }
    const advanced=fold("Guidage, shift et CLIP");advanced.append(el("p","gch-hint","Chaque case active la sortie booléenne correspondante et inscrit le réglage dans les métadonnées."));
    for(const [key,title,lo,hi,step] of [["guidance","Guidage",0,15,0.1],["shift","Shift",0,16,0.1],["clip_skip","CLIP skip",1,12,1]]){
        const line=el("div","gch-advanced"), toggle=el("input");toggle.type="checkbox";
        toggle.setAttribute("aria-label","Activer "+title); bind(toggle,"use_"+key,()=>toggle.checked);
        line.append(toggle); advanced.append(line);nums[key]=numeric(line,key,title,{min:lo,slide:hi,step,integer:key==="clip_skip"});
    }
    const lib=card(views.Profils,"Bibliothèque de profils");
    const name=field(lib,"Nom du profil",el("input"));name.maxLength=120;name.placeholder="Ex. Portrait en lumière naturelle";
    const group=field(lib,"Groupe du profil",el("select"));
    const manage=el("details","gch-manage-groups"); manage.append(el("summary",null,"Gérer les groupes")); lib.append(manage);
    const groupName=field(manage,"Nom du groupe",el("input")); groupName.maxLength=120; groupName.placeholder="Ex. Z-Image";
    const groupActions=el("div","gch-actions"); manage.append(groupActions);
    const addGroup=button("Créer le groupe",()=>hooks.groupAction?.("new"));
    const renameGroup=button("Renommer le groupe",()=>hooks.groupAction?.("rename"));
    const deleteGroup=button("Supprimer le groupe",()=>{groupMessage.textContent="Placer les profils de « "+group.value+" » dans « Sans groupe » et supprimer ce groupe ? Les profils de même nom seront numérotés."; groupConfirm.hidden=false;});
    groupActions.append(addGroup,renameGroup,deleteGroup);
    const groupConfirm=el("div","gch-confirm"), groupMessage=el("span"); groupConfirm.hidden=true; manage.append(groupConfirm);
    groupConfirm.append(groupMessage,button("Confirmer",()=>hooks.groupAction?.("delete")),button("Annuler",()=>groupConfirm.hidden=true));
    group.addEventListener("change",()=>{groupConfirm.hidden=true;hooks.refresh?.()});
    const modelList=el("datalist");modelList.id=id+"-models";lib.append(modelList);
    const model=field(lib,"Modèle associé",el("input"));model.setAttribute("list",modelList.id);model.placeholder="Nom ou fichier du checkpoint";bind(model,"model",()=>model.value);
    const actions=el("div","gch-actions");lib.append(actions);
    const buttons={};
    for(const [key,title] of [["new","Créer avec ces réglages"],["rename","Renommer"],["duplicate","Dupliquer"],["delete","Supprimer"]]){
        buttons[key]=button(title,()=>hooks.action?.(key),key==="new"?"gch-primary":null);actions.append(buttons[key]);
    }
    const lookup=el("div","gch-actions");lib.append(lookup);
    lookup.append(button("Rappeler le profil du modèle",()=>hooks.action?.("match")),button("Actualiser la liste",()=>hooks.action?.("refresh")));
    const transfers=el("div","gch-actions");lib.append(transfers);
    const file=el("input");file.type="file";file.accept=".json,application/json";file.hidden=true;lib.append(file);
    transfers.append(button("Importer un profil…",()=>file.click()),button("Exporter en JSON",()=>hooks.action?.("export")));
    file.addEventListener("change",async()=>{const f=file.files?.[0];file.value="";if(f)await hooks.importFile?.(f)});
    const confirm=el("div","gch-confirm");confirm.hidden=true;lib.append(confirm);
    const msg=el("span");confirm.append(msg,button("Supprimer",()=>hooks.action?.("confirmDelete")),button("Annuler",()=>confirm.hidden=true));
    const storage=el("p","gch-hint gch-storage");lib.append(storage);
    const meta=card(views["Métadonnées"],"Paramètres Civitai");
    const metaLabel=el("p","gch-hint");const preview=el("pre","gch-preview");meta.append(metaLabel,preview);
    const copy=button("Copier les paramètres",()=>hooks.copy?.(preview.textContent));meta.append(copy);
    const include=el("input");include.type="checkbox";const cl=el("label","gch-check");cl.append(include,document.createTextNode("Joindre le workflow ComfyUI au PNG"));meta.append(cl);
    bind(include,"embed_workflow",()=>include.checked);
    meta.append(el("p","gch-hint","Relie la sortie METADATA de Generation Control Unpack à Image Metadata Saver. La taille indiquée est celle de génération."));
    const save=get(".gch-save");
    save.onclick=()=>hooks.action?.("save");
    for(const ev of ["pointerdown","mousedown","click","dblclick","keydown","keyup","wheel"])root.addEventListener(ev,e=>e.stopPropagation());
    show("Génération");
    return {
        root,hooks,name,group,groupName,show,status:(message,error=false)=>{status.textContent=message;status.classList.toggle("gch-error",error)},
        catalog(data) {
            options(sam,data.samplers.map(x=>[x,x]));options(sched,data.schedulers.map(x=>[x,x]));
            modelList.replaceChildren(...data.models.map(s=>new Option(s,s)));
            storage.textContent=data.folder ? "Dossier des profils · "+data.folder : "";
        },
        profiles(records,starters,groups){
            const draft=group.value;
            const sorted=[...groups].sort((a,b)=>a.localeCompare(b));
            options(group,[["","Sans groupe"],...sorted.map(g=>[g,g])]);
            group.value=sorted.includes(draft)?draft:"";
            groupConfirm.hidden=true;
            profileList.render(records,starters,sorted);
        },
        values(s,active,dirty,owned,info){
            if (info !== displayedReference) {
                displayedReference=info; reference.hidden=!info;
                referenceNote.textContent=info?.note ?? "";
                if(info) referenceLink.href=info.source; else referenceLink.removeAttribute("href");
            }
            for(const [key,input] of controls){
                if(input.type==="checkbox")input.checked=!!s[key];
                else if(input.value!==String(s[key]) && !(document.activeElement===input && input.type==="number" && Number(input.value)===s[key]))input.value=s[key];
            }
            for(const [k,{range,slide,min}] of Object.entries(nums)){
                if(!range)continue;
                range.max=Math.max(slide,s[k]);range.value=s[k];
                range.style.setProperty("--fill",100*(s[k]-min)/(Number(range.max)-min)+"%");
            }
            const familyKey = Object.hasOwn(resolutionProfiles, s.format_profile) ? s.format_profile : "";
            if (familyKey !== displayedFamily) {
                family.value = displayedFamily = familyKey;
                resolutionOptions(fmt, resolutionProfiles[familyKey] ?? Object.values(resolutionProfiles).flat());
            }
            fmt.value=s.width+"x"+s.height;if(fmt.selectedIndex<0)fmt.value="";
            profileList.select(active);
            renameGroup.disabled=deleteGroup.disabled=!group.value;
            get(".gch-profile-state").textContent=dirty?"Profil modifié":owned?"Enregistré":active?"Préréglage":"Libre";
            save.disabled=owned&&!dirty;
            buttons.rename.disabled=buttons.delete.disabled=!owned;
        },
        preview(text,label){preview.textContent=text;metaLabel.textContent=label},
        confirmDelete(title){msg.textContent="Supprimer « "+title+" » ?";confirm.hidden=false},
        closeConfirm(){confirm.hidden=true;groupConfirm.hidden=true},
    };
}

