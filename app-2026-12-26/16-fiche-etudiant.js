    // -------------------------------------------------------------
    // FICHE ÉTUDIANT (administrateurs) : taux de présence et points dans tous les cours
    // - lue en direct dans les registres de tous les cours : aucune saisie supplémentaire, toujours à jour
    // - un étudiant est reconnu d'un cours à l'autre par son matricule, ou à défaut par son nom + prénom
    // -------------------------------------------------------------
    let ficheCache = {at: 0, payloads: null};
    let ficheTargetId = null;

    function canOpenStudentCard() {
      return typeof isLoggedAdmin === 'function' && isLoggedAdmin();
    }

    // attributs du nom d'étudiant dans les tableaux : cliquable seulement pour un administrateur
    function studentNameAttrs(std) {
      return canOpenStudentCard()
        ? `onclick="openStudentCard('${std.id}')" title="Voir la fiche de l'étudiant (présences et points de tous ses cours et de toutes les années)"`
        : '';
    }
    function studentNameClass() {
      return canOpenStudentCard() ? ' cursor-pointer hover:text-blue-700 hover:underline' : '';
    }

    function normKey(s) {
      return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    }
    function matKey(std) { return normKey(std && std.matricule).replace(/ /g, ''); }
    // nom + prénom : mots triés (insensible à l'ordre, aux accents, aux majuscules et au découpage nom / prénom)
    function nameKey(std) {
      return normKey(`${std.nom || ''} ${std.prenom || ''}`).split(' ').filter(Boolean).sort().join(' ');
    }
    function sameStudent(a, b) {
      const ma = matKey(a), mb = matKey(b);
      if (ma && mb) return ma === mb;
      const na = nameKey(a);
      return !!na && na === nameKey(b);
    }

    // Tous les registres : en ligne (Firestore) sinon copie locale ; le cours ouvert vient de la mémoire
    async function fetchAllPayloads(force) {
      if (!force && ficheCache.payloads && Date.now() - ficheCache.at < 20000) return ficheCache.payloads;
      const out = {};
      let online = false;
      if (db) {
        try {
          const snap = await yc(REMOTE_COLLECTION).get();
          snap.forEach(d => {
            try {
              const x = d.data();
              out[d.id] = typeof x.data === 'string' ? JSON.parse(x.data) : x.data;
            } catch (e) { /* registre illisible : ignoré */ }
          });
          online = true;
        } catch (e) {
          console.warn("Lecture des registres impossible :", e);
        }
      }
      courses.forEach(c => {
        if (out[c.id]) return;
        try {
          const raw = localStorage.getItem(storageKeyFor(c.id));
          if (raw) out[c.id] = JSON.parse(raw);
        } catch (e) { /* ignoré */ }
      });
      if (currentCourseId) out[currentCourseId] = JSON.parse(JSON.stringify(buildPayload()));
      ficheCache = {at: Date.now(), payloads: out, online};
      return out;
    }

    // Exécute fn avec les données d'un autre registre (mêmes fonctions de calcul que pour l'écran), puis restaure tout
    function withPayload(p, fn) {
      const bak = {students, sessions, attendanceData, abandonedStudents, aaGrades};
      try {
        students = p.students || [];
        sessions = p.sessions || [];
        attendanceData = p.attendanceData || {};
        abandonedStudents = p.abandonedStudents || {};
        aaGrades = p.aaGrades || {};
        return fn();
      } finally {
        students = bak.students;
        sessions = bak.sessions;
        attendanceData = bak.attendanceData;
        abandonedStudents = bak.abandonedStudents;
        aaGrades = bak.aaGrades;
      }
    }

    function studentResultInCourse(p, course, target) {
      return withPayload(p, () => {
        const std = students.find(s => sameStudent(s, target));
        if (!std) return null;
        // Taux calculé sur les séances POINTÉES (comme dans les Analyses) ; T, D, CM, E, J ne pénalisent pas.
        let done = 0, absences = 0, unpointed = 0, pts = 0;
        sessions.forEach(sess => {
          const r = attendanceData[`${std.id}_${sess.id}`];
          const st = r ? r.status : '?';
          if (!isSessionRealised(sess, st !== '?')) return;
          if (st === '?') { unpointed++; return; }
          if (['T', 'D', 'CM', 'E', 'J'].includes(st)) return;
          done++;
          if (st === 'A') absences++;
          else if (st === 'P' || st === 'M') pts += 1;
          else if (st === 'R') pts += (r.quotite !== undefined ? r.quotite : 1);
        });
        const nRaw = course ? parseInt(course.nbAA, 10) : NaN;
        const n = (nRaw >= 1 && nRaw <= MAX_AA) ? nRaw : 0;
        return {
          std, done, absences, n,
          rate: done ? Math.round(pts / done * 100) : null,
          unpointed,
          abandoned: !!abandonedStudents[std.id],
          aa: n ? computeAA(std.id, n) : null,
          byName: !(matKey(std) && matKey(target))
        };
      });
    }

    function ficheChip(v, k, fixed) {
      const base = "inline-flex items-center justify-center w-5 h-5 rounded text-[11px] font-bold mr-0.5";
      if (v === 'v') return `<span class="${base} bg-[#3f8a24] text-white${fixed ? ' opacity-70' : ''}" title="Acquis">✓</span>`;
      if (v === 'd') return `<span class="${base} bg-[#bae6fd] text-[#075985]${fixed ? ' opacity-70' : ''}" title="Dispensé">D</span>`;
      if (v === 'n') return `<span class="${base} ${k === 2 ? 'bg-red-600 text-white' : 'bg-[#ffc000] text-[#5c3d00]'}" title="Non acquis">✕</span>`;
      if (v === 'p') return `<span class="${base} bg-orange-500 text-white !text-[9px]" title="Pas présenté">PP</span>`;
      if (v === 'x') return `<span class="${base} bg-red-600 text-white" title="Abandon">✕</span>`;
      return `<span class="${base} bg-slate-100 text-slate-400 border border-slate-200">·</span>`;
    }

    function ficheSession(sd, k, n) {
      if (!sd) return '<span class="text-slate-400">AA non renseignés</span>';
      if (sd.state === 'locked-success') return '<span class="text-slate-400">non nécessaire (réussi en 1ʳᵉ session)</span>';
      if (sd.state === 'locked-pending') return '<span class="text-slate-400">–</span>';
      const chips = sd.cells.map((v, i) => ficheChip(v, k, sd.fixed && sd.fixed[i])).join('');
      const labels = k === 1
        ? {reussite: ['Réussite', 'text-emerald-700'], ajourne: ['Ajourné', 'text-amber-700'], refus: ['Refus', 'text-red-700'], pending: ['en cours', 'text-slate-400']}
        : {acquis: ['Acquis', 'text-emerald-700'], refus: ['Refus', 'text-red-700'], pending: ['en cours', 'text-slate-400']};
      const l = labels[sd.result] || ['–', 'text-slate-400'];
      const note = sd.note !== null && sd.note !== undefined ? `<span class="font-bold text-slate-800 mx-1">${sd.note}</span>` : '';
      return `<div class="whitespace-nowrap">${chips}</div><div class="mt-0.5">${note}<span class="font-bold ${l[1]}">${l[0]}</span></div>`;
    }

    function closeStudentCard() {
      document.getElementById('studentCardModal').classList.add('hidden');
    }

    let ficheTargetObj = null;
    function refreshStudentCard() {
      if (ficheTargetObj) openStudentCard(ficheTargetObj.id, true, ficheTargetObj);
      else if (ficheTargetId) openStudentCard(ficheTargetId, true);
    }
    // Depuis les Analyses : étudiant d'un autre cours que celui affiché
    let anaStuView = [];
    function openStudentCardFromAna(i) {
      const e = anaStuView[i];
      if (!e) return;
      const t = Object.assign({}, e.s, {id: '__ana__' + (e.s.id || i)});
      openStudentCard(t.id, false, t);
    }

    async function openStudentCard(studentId, force, targetObj) {
      if (!canOpenStudentCard()) return;
      const target = targetObj || students.find(s => s.id === studentId);
      if (!target) return;
      ficheTargetObj = targetObj || null;
      ficheTargetId = studentId;
      const body = document.getElementById('studentCardBody');
      document.getElementById('studentCardTitle').textContent = `${String(target.nom || '').toUpperCase()} ${target.prenom || ''}`.trim();
      document.getElementById('studentCardSub').textContent = target.matricule ? `Matricule : ${target.matricule}` : "Pas de matricule : reconnu dans les autres cours par son nom et prénom";
      body.innerHTML = '<p class="py-8 text-center text-slate-500">Lecture des registres de tous les cours…</p>';
      document.getElementById('studentCardModal').classList.remove('hidden');

      const payloads = await fetchAllPayloads(!!force);
      if (ficheTargetId !== studentId) return;
      const order = {};
      sortedCourses().forEach((c, i) => { order[c.id] = i; });
      const ids = Object.keys(payloads).sort((a, b) => (order[a] ?? 9999) - (order[b] ?? 9999));

      const rows = [];
      ids.forEach(id => {
        const c = courses.find(x => x.id === id) || null;
        const res = studentResultInCourse(payloads[id], c, target);
        if (res) rows.push({id, c, p: payloads[id], res});
      });

      // Parcours : les autres années scolaires (lecture seule), de la plus récente à la plus ancienne
      const others = [];
      const otherYears = yearList().filter(y => y !== YEAR && yearState(y) !== 'creation').sort().reverse();
      let histOk = true;
      for (const y of otherYears) {
        const yd = await fetchYearData(y, !!force);
        if (ficheTargetId !== studentId) return;
        if (!yd.ok) { histOk = false; continue; }
        const yrows = [];
        yd.courses.slice().sort((a, b) => String(a.codeUE || '').localeCompare(String(b.codeUE || ''))).forEach(c => {
          const pl = yd.payloads[c.id];
          if (!pl) return;
          const res = withMetaOf(pl, () => studentResultInCourse(pl, c, target));
          if (res) yrows.push({id: c.id, c, p: pl, res});
        });
        if (yrows.length) others.push({y, rows: yrows});
      }

      if (!rows.length && !others.length) {
        body.innerHTML = '<p class="py-8 text-center text-slate-500">Aucun registre ne contient cet étudiant' + (otherYears.length ? ' (ni dans les autres années).' : '.') + '</p>';
        return;
      }
      const rateCls = r => r === null ? 'text-slate-400' : r >= 80 ? 'text-emerald-700' : r >= 50 ? 'text-amber-600' : 'text-red-700';
      const avgOf = rs => { const a = rs.map(r => r.res.rate).filter(r => r !== null); return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null; };
      const tableOf = rs => {
        let h = `<table class="w-full text-xs border-collapse"><thead><tr class="bg-[#0a3a60] text-white text-left">
          <th class="px-2 py-1.5">UE</th><th class="px-2 py-1.5 text-center">Présence</th>
          <th class="px-2 py-1.5">1ʳᵉ session</th><th class="px-2 py-1.5">2ᵉ session</th></tr></thead><tbody>`;
        rs.forEach((r, i) => {
          const title = r.c ? `${r.c.codeUE || ''} - ${r.c.titre || r.c.intituleUE || ''}` : (r.p.courseTitle || r.id);
          const res = r.res;
          const det = (res.done ? `${res.absences} abs. / ${res.done} séance${res.done > 1 ? 's' : ''} pointée${res.done > 1 ? 's' : ''}` : 'aucune séance pointée')
            + (res.unpointed ? `<div class="text-amber-700">${res.unpointed} non pointée${res.unpointed > 1 ? 's' : ''}</div>` : '');
          h += `<tr class="${i % 2 ? 'bg-white' : 'bg-amber-50/40'} align-top border-b border-slate-200">
          <td class="px-2 py-1.5"><div class="font-bold text-slate-800">${escapeHtml(title)}</div>
            ${res.abandoned ? '<span class="px-1 rounded bg-red-100 text-red-700 font-bold text-[10px]">ABANDON</span>' : ''}
            ${res.byName ? '<span class="text-[10px] text-slate-400" title="Reconnu par nom et prénom (matricule absent d\'un des registres)">≈ par nom</span>' : ''}</td>
          <td class="px-2 py-1.5 text-center"><div class="font-bold text-sm ${rateCls(res.rate)}">${fmtRate(res.rate)}</div><div class="text-[10px] text-slate-500">${det}</div></td>
          <td class="px-2 py-1.5">${ficheSession(res.aa && res.aa.s1, 1, res.n)}</td>
          <td class="px-2 py-1.5">${ficheSession(res.aa && res.aa.s2, 2, res.n)}</td></tr>`;
        });
        return h + '</tbody></table>';
      };
      const multi = yearList().length > 1;
      const yearHead = (y, rs) => `<div class="mt-4 mb-1 px-2 py-1 bg-slate-100 border-l-4 border-[#0a3a60] font-bold text-sm text-[#0a3a60]">📅 ${y} <span class="font-normal text-xs text-slate-600">· ${yearStateLabel(y)} · ${rs.length} cours · présence moyenne : <strong class="${rateCls(avgOf(rs))}">${fmtRate(avgOf(rs))}</strong></span></div>`;
      const offline = (ficheCache.online === false || !histOk) ? '<span class="ml-2 text-amber-700 font-semibold">(hors ligne ou accès refusé : parcours peut être incomplet)</span>' : '';
      let html = '';
      if (!multi) {
        html += `<div class="mb-2 text-xs text-slate-600">${rows.length} cours · taux de présence moyen : <strong class="${rateCls(avgOf(rows))}">${fmtRate(avgOf(rows))}</strong>${offline}</div>` + tableOf(rows);
      } else {
        const nYears = (rows.length ? 1 : 0) + others.length;
        const nCours = rows.length + others.reduce((a, o) => a + o.rows.length, 0);
        html += `<div class="mb-1 text-xs text-slate-600">Parcours : <strong>${nYears} année${nYears > 1 ? 's' : ''}</strong> · ${nCours} cours${offline}</div>`;
        if (rows.length) html += yearHead(YEAR, rows) + tableOf(rows);
        others.forEach(o => { html += yearHead(o.y, o.rows) + tableOf(o.rows); });
      }
      body.innerHTML = html;
    }

    // -------------------------------------------------------------
    // TÉLÉPHONE : menu replié par défaut, largeurs de colonnes adaptées
    // -------------------------------------------------------------
    function isMobileView() {
      return window.matchMedia && window.matchMedia('(max-width: 767px)').matches;
    }
    function toggleMobileMenu() {
      const h = document.getElementById('appHeader');
      h.classList.toggle('mob-collapsed');
      document.getElementById('mobMenuBtn').textContent = h.classList.contains('mob-collapsed') ? '☰ Menu' : '✕ Fermer';
    }
    (function initMobileLayout() {
      const h = document.getElementById('appHeader');
      if (!h || !window.matchMedia) return;
      const mq = window.matchMedia('(max-width: 767px)');
      if (mq.matches) h.classList.add('mob-collapsed');
      const onChange = () => { try { renderTable(); } catch (e) { /* ignoré */ } };
      if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
    })();

