    // ----- Horaire annuel d'un enseignant (document à lui remettre : PDF via l'impression du navigateur) -----
    //  Tableau façon « horaire de bloc » : un bloc par jour (Lu à Sa), 6 plages (AM1, AM2, PM1, PM2, SOIR1, SOIR2), une colonne par semaine ;
    //  une couleur par UE avec son numéro (n), congés du calendrier en rouge, légende dessous avec l'heure exacte entre parenthèses.
    const PL_YBANDS = [['AM', 0, 750], ['PM', 750, 1020], ['SOIR', 1020, 1440]];   // AM : avant 12h30 · PM : 12h30-17h · SOIR : dès 17h (comme la vue mois)
    const PL_YCOLORS = ['#f4b183', '#c5e0b3', '#bdd7ee', '#ffe699', '#d9b3ff', '#9ee6e6', '#f8cbad', '#a9d18e', '#9dc3e6', '#ffd966', '#e2b4f0', '#8fe3cf', '#ffb3b3', '#d6dce4', '#d4cf9f', '#b4a7d6'];
    const plHM = m => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
    // Jours fermés pour l'affichage annuel : calendrier académique + congés scolaires FWB et jours fériés belges de l'année s'ils n'y figurent pas encore
    function plClosedForYear() {
      const y1 = parseInt(String(YEAR).slice(0, 4), 10), norm = c => ({from: c.from, to: c.to || c.from, label: c.label || 'Jour fermé'});
      const base = calendarClosed.map(norm), generic = c => c.label === 'Jour fermé';
      const extra = [];
      ((typeof FWB_SCHOOL_BREAKS !== 'undefined' && FWB_SCHOOL_BREAKS[y1]) || []).forEach(([from, to, label]) => extra.push({from, to, label}));
      try { belgianHolidays(y1).forEach(x => extra.push(norm(x))); } catch (e) { /* ignoré */ }
      const missing = extra.filter(x => !base.some(c => c.from <= x.from && c.to >= x.to));
      return [...base.filter(c => !generic(c)), ...missing, ...base.filter(generic)];
    }
    // Instantané publiable d'un enseignant : tout ce qu'il faut pour dessiner son horaire sans accéder au planning (réservé aux admins)
    function plYearSnapshot(email) {
      const e = plEm(email), t = teachersList.find(x => plEm(x.email) === e);
      const mine = plan.slots.filter(s => (s.teachers || []).some(x => plEm(x) === e));
      const ids = Array.from(new Set(mine.map(s => s.courseId)));
      const cs = ids.map(id => plCourse(id)).filter(Boolean).sort((a, b) => String(a.codeUE || '').localeCompare(String(b.codeUE || ''), 'fr', {numeric: true}));
      const courses = cs.map((c, i) => {
        const times = {};
        mine.filter(s => s.courseId === c.id).forEach(s => { (s.mode === 'one' ? [plDowOf(s.date)] : [s.dow]).forEach(dw => { times[`${dw}|${s.start}|${s.end}`] = [dw, s.start, s.end]; }); });
        return {id: c.id, n: i + 1, codeUE: c.codeUE || '', titre: c.titre || c.intituleUE || '', section: c.section || '', bloc: c.bloc || '', periodes: c.periodes || '', times: Object.values(times)};
      });
      const occ = [];
      mine.forEach(s => {
        const s0 = timeToMin(s.start), e0 = timeToMin(s.end); if (s0 == null || e0 == null) return;
        plOcc(s).forEach(iso => occ.push([iso, s.courseId, s0, e0, s.note || '']));
      });
      return {year: YEAR, email: e, name: t ? teacherLabel(t) : email, courses, occ, closed: plClosedForYear(), at: new Date().toISOString()};
    }
    // Horaire annuel d'un groupe d'étudiants (section + bloc) : tous les cours du bloc, avec le nom des enseignants
    function plGroups() {
      const seen = {};
      courses.forEach(c => {
        if (!plan.slots.some(s => s.courseId === c.id)) return;
        courseGroupsOf(c).forEach(g => { if (g.section) seen[g.key] = {section: g.section, bloc: g.bloc, name: [g.section, g.bloc].filter(Boolean).join(' - ')}; });
      });
      return Object.values(seen).sort((a, b) => a.name.localeCompare(b.name, 'fr', {numeric: true}));
    }
    function plGroupSnapshot(g) {
      const gk = grpKey(g.section, g.bloc), ids = new Set(courses.filter(c => courseGroupsOf(c).some(x => x.key === gk)).map(c => c.id));
      const mine = plan.slots.filter(s => ids.has(s.courseId));
      const cs = Array.from(new Set(mine.map(s => s.courseId))).map(id => plCourse(id)).filter(Boolean)
        .sort((a, b) => String(a.codeUE || '').localeCompare(String(b.codeUE || ''), 'fr', {numeric: true}));
      const list = cs.map((c, i) => {
        const times = {};
        const sl = mine.filter(s => s.courseId === c.id);
        sl.forEach(s => { (s.mode === 'one' ? [plDowOf(s.date)] : [s.dow]).forEach(dw => { times[`${dw}|${s.start}|${s.end}`] = [dw, s.start, s.end]; }); });
        const profs = Array.from(new Set(sl.flatMap(s => s.teachers || []).map(plEm))).map(plTeacherName).join(', ');
        return {id: c.id, n: i + 1, codeUE: c.codeUE || '', titre: c.titre || c.intituleUE || '', section: c.section || '', bloc: c.bloc || '', periodes: c.periodes || '', profs, times: Object.values(times)};
      });
      const occ = [];
      mine.forEach(s => {
        const s0 = timeToMin(s.start), e0 = timeToMin(s.end); if (s0 == null || e0 == null) return;
        plOcc(s).forEach(iso => occ.push([iso, s.courseId, s0, e0, s.note || '']));
      });
      const stages = (plan.stages || []).filter(st => plStageMatch(st, [gk])).map(st => ({from: st.from, to: st.to || st.from, label: st.label}));
      return {year: YEAR, email: '', name: g.name, courses: list, occ, closed: plClosedForYear(), stages, at: new Date().toISOString()};
    }
    function plStudentMenu() {
      const groups = plGroups();
      if (!groups.length) { alert("Aucune UE planifiée : planifiez d'abord les cours (onglet Planning)."); return; }
      const btns = groups.map(g => ({label: `🎓 ${g.name}`, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white', fn: () => plShowYear([plGroupSnapshot(g)])}));
      if (groups.length > 1) btns.push({label: `📄 Tous les blocs (${groups.length} pages)`, cls: 'bg-sky-600 hover:bg-sky-700 text-white', fn: () => plShowYear(groups.map(plGroupSnapshot))});
      btns.push({label: 'Annuler'});
      plChoice(`Horaire annuel des étudiants ${YEAR}`, "Document A4 paysage : tous les cours du bloc, une couleur et un numéro par UE, congés en rouge, légende avec l'enseignant et les heures. Choisissez le bachelier / bloc. Seules les UE déjà planifiées apparaissent.", btns);
    }
    function plYearPage(snap) {
      const num = {}; snap.courses.forEach(c => { num[c.id] = c.n; });
      const byDate = {}; let last = null;
      // remarques : repères numérotés dans les cases, texte en légende (par UE, avec les dates concernées)
      const noteNo = {}, noteList = {}; let nn = 0;
      const sup = n => String(n).split('').map(ch => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+ch]).join('');
      snap.courses.forEach(c => { snap.occ.filter(o => o[1] === c.id && o[4]).forEach(o => { const k = c.id + '|' + o[4]; if (!noteNo[k]) { noteNo[k] = ++nn; noteList[k] = {cid: c.id, text: o[4], dates: []}; } noteList[k].dates.push(o[0]); }); });
      snap.occ.forEach(([iso, cid, s0, e0, note]) => { (byDate[iso] = byDate[iso] || []).push({cid, s0, e0, note: note || '', key: cid + '|' + (note || '')}); if (!last || iso > last) last = iso; });
      const closedOf = d => {
        const iso = isoOf(d), sg = (snap.stages || []).find(c => c.from && iso >= c.from && iso <= (c.to || c.from));
        if (sg) return '§' + sg.label;   // « § » : période de stage (violet), prioritaire sur les congés : un stage peut avoir lieu pendant les vacances
        const hit = (snap.closed || []).find(c => c.from && iso >= c.from && iso <= (c.to || c.from));
        return hit ? (hit.label || 'Jour fermé') : null;
      };
      const y1 = parseInt(String(snap.year).slice(0, 4), 10) || new Date().getFullYear();
      const start = mondayOf(new Date(y1, 7, 24));
      let endD = new Date(y1 + 1, 6, 5); if (last && dateFromIso(last) > endD) endD = dateFromIso(last);
      const weeks = []; for (let d = new Date(start); d <= endD; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7)) weeks.push(new Date(d));
      const NAMES = ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa'], dm = d => `${d.getDate()}/${d.getMonth() + 1}`;
      const color = c => PL_YCOLORS[((num[c] || 1) - 1) % PL_YCOLORS.length];
      const cell = (iso, bi) => {   // UE occupant cette plage ce jour-là (la séance occupe toutes les plages qu'elle recouvre d'au moins 20 min)
        const [, b0, b1] = PL_YBANDS[bi];
        const hit = (byDate[iso] || []).find(o => Math.min(o.e0, b1) - Math.max(o.s0, b0) >= 20);
        return hit ? hit.key : null;   // « UE|remarque » : une remarque différente coupe la fusion des semaines
      };
      let blocks = '';
      const hasSat = snap.occ.some(o => { const d = dateFromIso(o[0]); return d && d.getDay() === 6; });   // samedi : seulement si l'enseignant y a cours
      const FULL = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'], nDays = hasSat ? 6 : 5;
      for (let di = 0; di < nDays; di++) {
        const days = weeks.map(w => new Date(w.getFullYear(), w.getMonth(), w.getDate() + di));
        const closed = days.map(d => (byDate[isoOf(d)] || []).length ? null : closedOf(d));   // un jour avec séance n'est jamais masqué par un congé
        let head = ''; days.forEach((d, i) => { head += `<th class="dt${closed[i] ? (closed[i][0] === '§' ? ' dc sg' : ' dc') : ''}">${dm(d)}</th>`; });
        // barres rouges (congés) : colonnes consécutives de même libellé fusionnées sur les 6 plages
        const bars = {}; for (let i = 0; i < days.length;) { if (!closed[i]) { i++; continue; } let j = i; while (j + 1 < days.length && closed[j + 1] === closed[i]) j++; bars[i] = {len: j - i + 1, label: closed[i]}; i = j + 1; }
        let rows = '';
        for (let bi = 0; bi < PL_YBANDS.length; bi++) {
          let tds = '';
          for (let i = 0; i < days.length;) {
            if (closed[i]) { if (bi === 0 && bars[i]) tds += `<td class="cl${bars[i].label[0] === '§' ? ' sg' : ''}" rowspan="${PL_YBANDS.length}" colspan="${bars[i].len}"><div class="v">${escapeHtml(bars[i].label.replace(/^§/, ''))}</div></td>`; i += bars[i] ? bars[i].len : 1; continue; }
            const ck = cell(isoOf(days[i]), bi);
            if (!ck) { tds += '<td></td>'; i++; continue; }
            const cid = ck.split('|')[0], mark = noteNo[ck] ? '<span class="mk">' + sup(noteNo[ck]) + '</span>' : '';   // case vide : une case par semaine, quadrillage visible comme dans Excel
            let j = i;
            while (j + 1 < days.length && !closed[j + 1] && cell(isoOf(days[j + 1]), bi) === ck) j++;
            tds += `<td class="uc" colspan="${j - i + 1}" style="background:${color(cid)}">(${num[cid]})${mark}</td>`;
            i = j + 1;
          }
          rows += `<tr>${bi === 0 ? `<td class="dn" rowspan="${PL_YBANDS.length}"><div class="v">${FULL[di]}</div></td>` : ''}<td class="bn">${PL_YBANDS[bi][0]}</td>${tds}</tr>`;
        }
        blocks += `<table><colgroup><col style="width:6mm"><col style="width:9mm">${weeks.map(() => '<col>').join('')}</colgroup><thead><tr><th colspan="2"></th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
      }
      const legend = snap.courses.map(c => {
        const when = c.times.slice().sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1]))).map(([dw, s, e]) => `${NAMES[dw - 1] || '?'} (${plHM(timeToMin(s))}-${plHM(timeToMin(e))})`).join(' · ');
        return `<table class="lgt"><tr><td class="lgn" style="background:${color(c.id)}">(${c.n})</td><td class="lgd"><b>${escapeHtml(c.codeUE)} ${escapeHtml(c.titre)}</b>${c.periodes ? ' (' + escapeHtml(String(c.periodes)) + ')' : ''}<br><span class="gr">${escapeHtml(c.profs ? c.profs : [c.section, c.bloc].filter(Boolean).join(' · '))}</span>${when ? ' — <b>' + escapeHtml(when) + '</b>' : ''}${Object.keys(noteList).filter(k => noteList[k].cid === c.id).map(k => { const nl = noteList[k], ds = Array.from(new Set(nl.dates)).sort(); const dtxt = ds.length > 6 ? `${ds.length} séances du ${dm(dateFromIso(ds[0]))} au ${dm(dateFromIso(ds[ds.length - 1]))}` : ds.map(d => dm(dateFromIso(d))).join(', '); const quand = ds.length === 1 ? 'le ' + dtxt : (ds.length > 6 ? dtxt : 'les ' + dtxt); return `<br><span class="nt">– <b>${sup(noteNo[k])}</b> <b>${escapeHtml(nl.text)}</b> ${escapeHtml(quand)}</span>`; }).join('')}</td></tr></table>`;
      }).join('') || '<p>Aucune UE planifiée.</p>';
      return `<section><h1>Année scolaire ${escapeHtml(String(snap.year).replace('-', '/'))} - ${escapeHtml(snap.name)}</h1>${blocks}<div class="lgs">${legend}</div><p class="ft">AM : cours commençant avant 12h30 · PM : de 12h30 à 17h · SOIR : dès 17h (heure exacte entre parenthèses dans la légende). Rouge : congé / jour fermé.${(snap.stages || []).length ? ' Violet : période de stage.' : ''} Horaire provisoire susceptible d'être modifié.</p></section>`;
    }
    function plYearDocument(snaps) {
      const css = `@page{size:A4 landscape;margin:6mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact;box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;margin:0;color:#000}
        section{page-break-after:always}section:last-child{page-break-after:auto}h1{background:#000;color:#fff;font-size:12pt;text-align:center;margin:0 0 1.5mm;padding:1mm}
        table{width:100%;table-layout:fixed;border-collapse:collapse;margin-bottom:.6mm}td,th{border:.25mm solid #000;padding:0;overflow:hidden}
        th.dt{background:#000;color:#fff;font-size:4.8pt;font-weight:normal;height:2.8mm;text-align:center}th.dc{background:#b22222}
        td{height:9mm;font-size:7pt;line-height:1}td.dn{background:#000;color:#fff;font-size:8pt;text-align:center;font-weight:bold;letter-spacing:.3mm}td.bn{background:#999;font-size:6.5pt;font-weight:bold;text-align:center}
        td.uc{text-align:left;padding-left:.4mm;font-weight:bold;white-space:nowrap}td.uc .mk{font-size:11pt;line-height:0;font-weight:bold;color:#7c2d12}.nt{color:#7c2d12}td.cl.sg{background:#5b21b6}th.dc.sg{background:#5b21b6;color:#fff}td.cl{background:#b22222;color:#fff;text-align:center;font-size:6pt;font-weight:bold}
        .v{writing-mode:vertical-rl;transform:rotate(180deg);margin:auto;white-space:nowrap}
        .lgs{column-count:2;column-gap:5mm;margin-top:2mm;font-size:7.5pt}.lgt{break-inside:avoid;margin:0 0 1mm;table-layout:auto}.lgt td{height:auto;font-size:7.5pt;line-height:1.25;padding:.6mm 1.2mm}.lgn{width:11mm;text-align:center;font-weight:bold;vertical-align:middle}.lgd{vertical-align:middle}.gr{color:#444}
        .ft{font-size:6pt;color:#555;margin:1.5mm 0 0}.bar{padding:6px;background:#e2e8f0;font-size:13px}.bar button{padding:6px 14px;font-weight:bold;cursor:pointer}@media print{.bar{display:none}}`;
      const bar = `<div class="bar"><button onclick="window.print()">🖨 Imprimer / Enregistrer en PDF</button> &nbsp; Dans la fenêtre d'impression : « Enregistrer au format PDF » (cochez « Graphiques d'arrière-plan » si les couleurs manquent).</div>`;
      return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Horaire annuel</title><style>${css}</style></head><body>${bar}${snaps.map(plYearPage).join('')}</body></html>`;
    }
    function plShowYear(snaps) {
      if (!snaps.length) { alert("Aucun horaire à afficher."); return; }
      const win = window.open('', '_blank');
      if (!win) { alert("Le navigateur a bloqué l'ouverture de la fenêtre : autorisez les fenêtres pop-up pour ce site puis recommencez."); return; }
      win.document.open(); win.document.write(plYearDocument(snaps)); win.document.close();
    }
    // Admin : publie l'horaire annuel dans l'espace de chaque enseignant (collection « horaires », un document par enseignant)
    async function plPublishYear(emails) {
      if (YEAR_RO) { roBlock(); return; }
      if (!isLoggedAdmin()) return;
      let ok = 0; const errors = [];
      for (const em of emails) {
        plSay('Publication : ' + plTeacherName(em) + '…');
        const snap = plYearSnapshot(em);
        try {
          if (db) await yc('horaires').doc(plEm(em)).set({year: YEAR, publishedAt: snap.at, data: JSON.stringify(snap)});
          try { localStorage.setItem('CESNA_HORAIRE_' + plEm(em) + '_' + YEAR, JSON.stringify(snap)); } catch (e) { /* ignoré */ }
          ok++;
        } catch (e) { errors.push(`${plTeacherName(em)} : ${(e && e.code === 'permission-denied') ? 'refusé par Firestore (règles « horaires » à publier)' : ((e && e.message) || e)}`); }
      }
      plSay(errors.length ? 'Terminé avec erreurs' : '✔ Publié');
      alert(`${ok} horaire(s) publié(s) pour ${YEAR}. Chaque enseignant le retrouve dans « Mon horaire » → « Horaire annuel ».` + (errors.length ? `\n\nErreurs :\n• ${errors.join('\n• ')}` : ''));
    }
    function plYearMenu() {
      const planned = teachersList.filter(t => plan.slots.some(s => (s.teachers || []).some(x => plEm(x) === plEm(t.email)))).sort((a, b) => teacherLabel(a).localeCompare(teacherLabel(b), 'fr'));
      const all = planned.map(t => plEm(t.email)), btns = [];
      if (plViewMode === 'teacher' && plTeacherSel) btns.push({label: `📄 Afficher / imprimer : ${plTeacherName(plTeacherSel)}`, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white', fn: () => plShowYear([plYearSnapshot(plTeacherSel)])});
      if (all.length) {
        btns.push({label: `📄 Afficher / imprimer tous les enseignants (${all.length} pages)`, cls: 'bg-sky-600 hover:bg-sky-700 text-white', fn: () => plShowYear(all.map(plYearSnapshot))});
        btns.push({label: `📤 PUBLIER pour les ${all.length} enseignants (ils le voient dans « Mon horaire »)`, cls: 'bg-indigo-700 hover:bg-indigo-800 text-white', fn: () => { if (confirm(`Publier l'horaire annuel ${YEAR} dans l'espace de ${all.length} enseignant(s) ? Une version déjà publiée sera remplacée.`)) plPublishYear(all); }});
      }
      btns.push({label: 'Annuler'});
      plChoice(`Horaire annuel ${YEAR}`, (plViewMode === 'teacher' && plTeacherSel ? '' : "Pour un seul enseignant : passez d'abord en « Vue par enseignant » et choisissez-le.\n\n") + "Document A4 paysage : une couleur et un numéro par UE, la légende dessous avec l'heure exacte. « Publier » le met à disposition de chaque enseignant (bouton « Mon horaire »). Il faut republier après une modification du planning.", btns);
    }
    // Enseignant : consulte l'horaire annuel publié à son nom
    async function openMyYearTimetable() {
      if (!sessionUser || !sessionUser.email) return;
      const em = String(sessionUser.email).toLowerCase(); let snap = null;
      if (db) {
        try { const s = await yc('horaires').doc(em).get(); if (s.exists) snap = JSON.parse((s.data() || {}).data || 'null'); }
        catch (e) { if (e && e.code === 'permission-denied') { alert("Accès refusé : les règles Firestore « horaires » ne sont pas encore publiées. Prévenez l'administration."); return; } }
      }
      if (!snap) { try { const raw = localStorage.getItem('CESNA_HORAIRE_' + em + '_' + YEAR); if (raw) snap = JSON.parse(raw); } catch (e) { /* ignoré */ } }
      if (!snap) { alert(`Votre horaire annuel ${YEAR} n'a pas encore été publié par l'administration.`); return; }
      plShowYear([snap]);
    }

