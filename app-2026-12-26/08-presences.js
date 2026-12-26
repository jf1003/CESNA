    // -------------------------------------------------------------
    // RENDU VISUEL DU TABLEAU (AVEC CRUD ÉTUDIANTS)
    // -------------------------------------------------------------
    function renderTable() {
      renderAttendanceTable();
      if (currentView === 'points') renderGradesTable();
    }

    function renderAttendanceTable() {
      sortSessions();
      const datesRow = document.getElementById('headerRowDates');
      const hoursRow = document.getElementById('headerRowHours');

      while (datesRow.children.length > 4) datesRow.removeChild(datesRow.lastChild);
      while (hoursRow.children.length > 2) hoursRow.removeChild(hoursRow.lastChild);

      sessions.forEach((sess) => {
        const thDate = document.createElement('th');
        thDate.className = "w-14 min-w-[56px] max-w-[56px] py-1 px-0.5 text-center font-bold border border-slate-400 text-white cursor-pointer hover:bg-blue-900 transition";
        thDate.innerText = sess.date + (sess.note ? ' 📝' : '');
        thDate.title = `Séance ${sess.date} (${sess.start} - ${sess.end}) - Cliquez pour marquer 'P' pour tous`;
        if (sess.note) thDate.title += `\nRemarque : ${sess.note}`;
        if (sess.teachers && sess.teachers.length) thDate.title += `\nEnseignant de la séance : ${sess.teachers.map(t => { try { return plTeacherName(t); } catch (e) { return t; } }).join(', ')}`;
        thDate.onclick = () => fillEntireSession(sess.id, 'P');
        if (!canPointSession(sess)) thDate.className += ' opacity-60';
        datesRow.appendChild(thDate);

        const thHours = document.createElement('th');
        thHours.className = "w-14 min-w-[56px] max-w-[56px] py-0.5 px-0.5 text-[9px] leading-tight text-center font-normal border border-slate-400 text-white";
        thHours.innerHTML = `${sess.start}<br>${sess.end}`;
        const delBtn = document.createElement('button');
        delBtn.textContent = '🗑';
        delBtn.title = `Supprimer la séance du ${sess.date}`;
        delBtn.className = 'block mx-auto mt-0.5 text-[11px] leading-none opacity-60 hover:opacity-100 hover:scale-125 transition';
        delBtn.onclick = (e) => { e.stopPropagation(); deleteSession(sess.id); };
        const editBtn = document.createElement('button');
        editBtn.textContent = '✏';
        editBtn.title = `Modifier la date et les heures de la séance du ${sess.date}`;
        editBtn.className = 'text-[11px] leading-none opacity-60 hover:opacity-100 hover:scale-125 transition';
        editBtn.onclick = (e) => { e.stopPropagation(); openEditSessionModal(sess.id); };
        delBtn.className = 'text-[11px] leading-none opacity-60 hover:opacity-100 hover:scale-125 transition';
        const btnRow = document.createElement('div');
        btnRow.className = 'flex items-center justify-center gap-1.5 mt-0.5';
        btnRow.appendChild(editBtn);
        btnRow.appendChild(delBtn);
        if (isLoggedAdmin()) thHours.appendChild(btnRow);   // modifier / supprimer une séance : réservé aux admins
        const locExc = sessionLocalException(sess.id);
        if (locExc) {
          const lb = document.createElement('div');
          lb.className = 'inline-block max-w-full truncate text-[12px] font-black text-red-700 bg-yellow-300 border-2 border-red-600 rounded px-1.5 py-0.5 leading-none mt-1 shadow';
          lb.textContent = '📍 ' + locExc.num;
          lb.title = 'ATTENTION, changement de local pour cette séance : ' + locExc.label;
          if (btnRow.parentNode === thHours) thHours.insertBefore(lb, btnRow); else thHours.appendChild(lb);
        }
        hoursRow.appendChild(thHours);
      });

      const tbody = document.getElementById('studentTableBody');
      tbody.innerHTML = '';

      if (!currentCourseId) {
        const welcomeTr = document.createElement('tr');
        welcomeTr.innerHTML = `
          <td colspan="4" class="py-16 px-6 text-center bg-white">
            <p class="font-bold text-[#0a3a60] text-lg mb-1">Choisissez votre UE dans le menu déroulant</p>
            <p class="text-xs text-slate-500">Utilisez la liste en haut à gauche pour ouvrir le registre de présences de votre cours.</p>
          </td>
        `;
        tbody.appendChild(welcomeTr);
        updateGlobalStats();
        return;
      }

      if (students.length === 0) {
        const totalCols = 4 + sessions.length;
        const emptyTr = document.createElement('tr');
        emptyTr.innerHTML = `
          <td colspan="${totalCols}" class="py-12 px-4 text-center text-slate-400 bg-white">
            <p class="font-bold text-slate-700 text-sm mb-1">Aucun étudiant dans ce registre</p>
            ${isLoggedAdmin() ? `<p class="text-xs text-slate-500 mb-2">Importez le fichier de données <strong>donnees.xls</strong> ou collez votre liste d'étudiants.</p>
            <button onclick="openImportModal()" class="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded shadow transition">
              Importer Données / Excel
            </button>` : `<p class="text-xs text-slate-500 mb-2">La liste des étudiants est encodée par l'administration.</p>`}
          </td>
        `;
        tbody.appendChild(emptyTr);
        updateGlobalStats();
        return;
      }

      students.forEach((std, index) => {
        const tr = document.createElement('tr');
        tr.className = index % 2 === 0 ? "bg-amber-50/30 hover:bg-yellow-50" : "bg-white hover:bg-yellow-50";

        const isAbandoned = !!abandonedStudents[std.id];
        const studentRate = calculateStudentRate(std.id);

        // Col 1 : N°
        const tdIndex = document.createElement('td');
        tdIndex.className = "py-2 px-1 text-center font-medium border border-slate-300 text-slate-700";
        tdIndex.innerText = index + 1;
        tr.appendChild(tdIndex);

        // Col 2 : Nom & Prénom + Boutons CRUD
        const tdName = document.createElement('td');
        tdName.className = "py-1.5 px-3 border border-slate-300 leading-tight group";
        tdName.innerHTML = `
          <div class="flex items-center justify-between gap-1">
            <div class="min-w-0 flex-1">
              <div class="font-bold uppercase text-slate-900 truncate${studentNameClass()}" ${studentNameAttrs(std)}>${escapeHtml(std.nom)}</div>
              <div class="capitalize text-slate-600 truncate flex items-center gap-1.5">
                <span>${escapeHtml(std.prenom)}</span>
                ${std.matricule ? `<span class="text-[10px] text-slate-400 font-mono">(${escapeHtml(std.matricule)})</span>` : ''}
              </div>
            </div>
            <!-- Boutons CRUD Étudiant -->
            <div class="flex items-center gap-0.5 opacity-40 group-hover:opacity-100 transition flex-shrink-0">
              <button onclick="openEditStudentModal('${std.id}')" title="Modifier l'étudiant"
                class="p-1 text-blue-700 hover:bg-blue-100 rounded text-xs transition">✏️</button>
              <button onclick="deleteStudent('${std.id}')" title="Supprimer l'étudiant"
                class="p-1 text-rose-700 hover:bg-rose-100 rounded text-xs transition">🗑</button>
            </div>
          </div>
        `;
        tr.appendChild(tdName);

        // Col 3 : Taux Prés.
        const tdRate = document.createElement('td');
        tdRate.className = "py-2 px-1 text-center font-bold border border-slate-300";
        tdRate.innerText = fmtRate(studentRate);
        if (studentRate === null) tdRate.classList.add('text-slate-400');
        else if (studentRate >= 80) tdRate.classList.add('text-emerald-700');
        else if (studentRate >= 50) tdRate.classList.add('text-amber-700');
        else tdRate.classList.add('text-rose-700');
        tr.appendChild(tdRate);

        // Col 4 : Abandon (NON / OUI)
        const tdAbandon = document.createElement('td');
        tdAbandon.className = "py-2 px-1 text-center font-bold border border-slate-300 cursor-pointer select-none";
        tdAbandon.innerHTML = isAbandoned
          ? `<span class="text-red-700 bg-red-100 px-1.5 py-0.5 rounded border border-red-300">OUI</span>`
          : `<span class="text-emerald-800">NON</span>`;
        tdAbandon.onclick = () => toggleAbandon(std.id);
        tr.appendChild(tdAbandon);

        // Colonnes des Séances
        sessions.forEach(sess => {
          const tdCell = document.createElement('td');
          tdCell.className = "w-14 min-w-[56px] max-w-[56px] py-1 px-0.5 text-center font-bold border border-slate-300 cursor-pointer transition select-none";

          const record = attendanceData[`${std.id}_${sess.id}`];
          const status = record ? record.status : '?';

          tdCell.innerText = status;

          if (status === 'P') {
            tdCell.className += " bg-[#00ff66] text-[#006622] hover:brightness-95";
          } else if (status === 'M') {
            tdCell.className += " bg-[#6ee7b7] text-[#047857] hover:brightness-95";
          } else if (status === 'R') {
            tdCell.className += " bg-striped-retard hover:brightness-95";
            if (record && (record.lateMin > 0 || record.earlyMin > 0)) {
              tdCell.title = `Retard : +${record.lateMin}m / Dép : -${record.earlyMin}m (${Math.round(record.quotite * 100)}%)`;
            }
          } else if (status === 'A') {
            tdCell.className += " bg-[#fca5a5] text-[#991b1b] hover:brightness-95";
          } else if (status === 'T') {
            tdCell.className += " bg-[#ddd6fe] text-[#5b21b6] hover:brightness-95";
            tdCell.title = "Inscription tardive (non pénalisé)";
          } else if (status === 'D') {
            tdCell.className += " bg-[#bae6fd] text-[#075985] hover:brightness-95";
            tdCell.title = "Dispensé (non pénalisé)";
          } else if (status === 'CM') {
            tdCell.className += " bg-[#fde68a] text-[#92400e] hover:brightness-95";
            tdCell.title = "Certificat médical (non pénalisé)";
          } else if (status === 'E') {
            tdCell.className += " bg-[#fdba74] text-[#9a3412] hover:brightness-95";
            tdCell.title = "Absence de l'enseignant (non pénalisé)";
          } else if (status === 'J') {
            tdCell.className += " bg-[#99f6e4] text-[#115e59] hover:brightness-95";
            tdCell.title = "Absence justifiée (non pénalisé)";
          } else {
            tdCell.className += " text-slate-400 hover:bg-slate-200";
          }

          if (record && record.validatedAt && isAdminStatus(status)) {
            tdCell.title += ` · validé par l'admin le ${new Date(record.validatedAt).toLocaleString('fr-BE')}`;
          }

          const whoTxt = recWhoText(record);
          if (whoTxt) tdCell.title = (tdCell.title ? tdCell.title + '\n' : '') + whoTxt;

          if (!canPointSession(sess)) {
            tdCell.className = tdCell.className.replace('cursor-pointer', 'cursor-not-allowed') + ' opacity-60';
            tdCell.title = (tdCell.title ? tdCell.title + '\n' : '') + `Séance de ${sessionOwnerText(sess)} : lecture seule pour vous`;
          }
          tdCell.onclick = () => openPointageModal(std, sess);
          tr.appendChild(tdCell);
        });

        tbody.appendChild(tr);
      });

      updateGlobalStats();
    }

       function updateGlobalStats() {
      document.getElementById('statStudentCount').innerText = students.length;
      document.getElementById('statSessionCount').innerText = sessions.length;

      let totalRate = 0;
      let counted = 0;
      students.forEach(st => {
        const r = calculateStudentRate(st.id);
        if (r !== null) { totalRate += r; counted++; }
      });
      document.getElementById('statAveragePresence').innerText = counted === 0 ? "–" : `${Math.round(totalRate / counted)} %`;

      // Périodes données (séances passées ou déjà pointées) / total des séances encodées
        let givenP = 0;
      sessions.forEach(sess => {
        const n = sessionPeriods(sess);
        if (n === null) return;
        const encoded = students.some(st => {
          const r = attendanceData[`${st.id}_${sess.id}`];
          return r && r.status && r.status !== '?';
        });
        if (isSessionRealised(sess, encoded)) givenP += n;
      });
      const pEl = document.getElementById('statPeriods');
      if (pEl) pEl.innerText = `${givenP} p`;
    }

    function toggleAbandon(studentId) {
      if (roBlock() || gradeLocked()) return;
      indicateSaving();
      abandonedStudents[studentId] = !abandonedStudents[studentId];
      saveToStorage();
      renderTable();
    }

    // -------------------------------------------------------------
    // VALIDATION ADMINISTRATEUR : T, D, CM, E et J ne peuvent être posés ou modifiés que par un administrateur connecté
    // -------------------------------------------------------------
    const ADMIN_STATUSES = ['T', 'D', 'CM', 'E', 'J'];

    function isAdminStatus(status) {
      return ADMIN_STATUSES.includes(status);
    }

    function adminUnlocked() {
      return isLoggedAdmin();
    }

    // Exécute `action` si l'utilisateur connecté est administrateur, sinon explique le refus
    function requireAdmin(message, action) {
      if (adminUnlocked()) { action(); return; }
      alert(message + "\n\n(Connectez-vous avec un compte administrateur pour le faire.)");
    }

    // Traçabilité : qui a encodé le pointage et quand (visible au survol de la case)
    function whoStamp() {
      const u = sessionUser || {};
      const name = `${String(u.nom || '').toUpperCase()} ${u.prenom || ''}`.trim() || u.email || '';
      return {by: u.email || '', byName: name, at: new Date().toISOString()};
    }
    function recWhoText(rec) {
      if (!rec || !rec.status || rec.status === '?') return '';
      if (!rec.by && !rec.byName) return 'Encodeur non enregistré (pointage encodé avant l\'activation du suivi)';
      let when = '';
      try { when = new Date(rec.at).toLocaleString('fr-BE', {dateStyle: 'short', timeStyle: 'short'}); } catch (e) { /* ignoré */ }
      return `Encodé par ${rec.byName || rec.by}${when ? ' le ' + when : ''}`;
    }

    function fillEntireSession(sessionId, defaultStatus) {
      if (roBlock()) return;
      { const sx = sessions.find(x => x.id === sessionId); if (sx && !canPointSession(sx)) { denyPointage(sx); return; } }
      // Les pointages T, D, CM, E et J (validés par l'admin) ne sont jamais écrasés par un « tous présents »
      const keep = students.filter(s => {
        const r = attendanceData[`${s.id}_${sessionId}`];
        return r && isAdminStatus(r.status);
      }).length;
      const note = keep > 0 ? `\n\n(${keep} pointage(s) T, D, CM, E ou J validé(s) par l'admin ne seront pas modifiés.)` : '';
      if (confirm(`Voulez-vous marquer tous les étudiants comme '${defaultStatus}' pour cette séance ?${note}`)) {
        indicateSaving();
        students.forEach(s => {
          const key = `${s.id}_${sessionId}`;
          if (attendanceData[key] && isAdminStatus(attendanceData[key].status)) return;
          attendanceData[key] = Object.assign({
            status: defaultStatus,
            lateMin: 0,
            earlyMin: 0,
            quotite: 1.0
          }, whoStamp());
        });
        saveToStorage();
        renderTable();
      }
    }

    // -------------------------------------------------------------
    // MODALE DE POINTAGE INSTANTANÉ (CLIC UNIQUE)
    // -------------------------------------------------------------
    function openPointageModal(student, session) {
      if (roBlock()) return;
      if (!canPointSession(session)) { denyPointage(session); return; }
      currentCell.studentId = student.id;
      currentCell.sessionId = session.id;

      document.getElementById('modalHeaderTitle').innerText = `${session.date} - ${session.start} > ${session.end}`;
      document.getElementById('modalStudentName').innerText = `${student.nom} ${student.prenom}`;

      document.getElementById('retardSlidersBox').classList.add('hidden');
      document.getElementById('lateArrivalSlider').value = 0;
      document.getElementById('earlyDepartureSlider').value = 0;
      document.getElementById('lateArrivalLabel').innerText = "0 min";
      document.getElementById('earlyDepartureLabel').innerText = "0 min";
      document.getElementById('retardPercentBadge').innerText = "100 % retenu";

      const existing = attendanceData[`${student.id}_${session.id}`];
      if (existing && existing.status === 'R') {
        document.getElementById('lateArrivalSlider').value = existing.lateMin || 0;
        document.getElementById('earlyDepartureSlider').value = existing.earlyMin || 0;
        onRetardSliderChange();
      }

      document.getElementById('pointageModal').classList.remove('hidden');
    }

    function closePointageModal() {
      document.getElementById('pointageModal').classList.add('hidden');
      document.getElementById('modalLegendBox').classList.add('hidden');
    }

    function commitStatus(studentId, sessionId, status) {
      indicateSaving();
      const rec = {
        status: status,
        lateMin: 0,
        earlyMin: 0,
        quotite: (status === 'P' || status === 'M') ? 1.0 : 0
      };
      Object.assign(rec, whoStamp());
      // T, D, CM : on garde la date de validation par l'admin (traçabilité pour le contrôle)
      if (isAdminStatus(status)) rec.validatedAt = new Date().toISOString();
      attendanceData[`${studentId}_${sessionId}`] = rec;
      saveToStorage();
      closePointageModal();
      renderTable();
      if (status === 'E') propagateTeacherAbsence(sessionId);   // absence de l'enseignant : tous les étudiants de la journée
      if (status === 'T') propagateLateEnrollment(studentId, sessionId);   // inscription tardive : aussi dans les autres cours
    }

    // E = absence de l'enseignant : s'applique à tous les étudiants du cours pour les séances de la même date
    function propagateTeacherAbsence(sessionId) {
      const ref = sessions.find(x => x.id === sessionId);
      if (!ref) return;
      const sameDay = sessions.filter(x => (x.id === sessionId || x.date === ref.date) && canPointSession(x));   // seulement les séances que cet enseignant peut pointer
      let empty = 0, replace = 0;
      const todo = [];
      sameDay.forEach(se => students.forEach(st => {
        const key = `${st.id}_${se.id}`;
        const r = attendanceData[key];
        const cur = r && r.status ? r.status : '?';
        if (isAdminStatus(cur)) return;             // T, D, CM, E, J : jamais écrasés
        todo.push(key);
        if (cur === '?') empty++; else replace++;
      }));
      if (!todo.length) return;
      let onlyEmpty = false;
      if (replace > 0) {
        onlyEmpty = !confirm(`Absence de l'enseignant le ${ref.date} : « E » sera appliqué à tous les étudiants.\n\n${replace} case(s) déjà pointée(s) (P, M, R, A) seront remplacées.\nLes T, D, CM et J existants sont conservés.\n\nOK = remplacer ; Annuler = ne remplir que les cases vides (${empty}).`);
      }
      indicateSaving();
      const stamp = new Date().toISOString();
      todo.forEach(key => {
        const r = attendanceData[key];
        if (onlyEmpty && r && r.status && r.status !== '?') return;
        attendanceData[key] = Object.assign({status: 'E', lateMin: 0, earlyMin: 0, quotite: 0, validatedAt: stamp}, whoStamp());
      });
      saveToStorage();
      renderTable();
    }

    function applyStatusAndClose(status) {
      const sid = currentCell.studentId, sess = currentCell.sessionId;
      const existing = (attendanceData[`${sid}_${sess}`] || {}).status || '?';

      // Poser, modifier ou effacer un T / D / CM demande le code administrateur
      if (isAdminStatus(status) || isAdminStatus(existing)) {
        if (status === existing) { closePointageModal(); return; }   // rien à changer
        const msg = isAdminStatus(status)
          ? `Le pointage « ${status} » doit être validé par un administrateur.`
          : `Ce pointage « ${existing} » a été validé par un administrateur : seul un administrateur peut le modifier.`;
        requireAdmin(msg, () => commitStatus(sid, sess, status));
        return;
      }
      commitStatus(sid, sess, status);
    }

    function openRetardSliders() {
      document.getElementById('retardSlidersBox').classList.toggle('hidden');
    }

    function onRetardSliderChange() {
      const late = parseInt(document.getElementById('lateArrivalSlider').value, 10);
      const early = parseInt(document.getElementById('earlyDepartureSlider').value, 10);

      document.getElementById('lateArrivalLabel').innerText = `${late} min`;
      document.getElementById('earlyDepartureLabel').innerText = `${early} min`;

      const totalSessionMin = 315;
      const missedMin = Math.min(totalSessionMin, late + early);
      const attendedMin = Math.max(0, totalSessionMin - missedMin);
      const quotite = attendedMin / totalSessionMin;

      const pct = Math.round(quotite * 100);
      document.getElementById('retardPercentBadge').innerText = `${pct} % retenu`;
    }

    function applyRetardAndClose() {
      const sid = currentCell.studentId, sess = currentCell.sessionId;
      const existing = (attendanceData[`${sid}_${sess}`] || {}).status || '?';
      const late = parseInt(document.getElementById('lateArrivalSlider').value, 10);
      const early = parseInt(document.getElementById('earlyDepartureSlider').value, 10);
      const totalSessionMin = 315;
      const missedMin = Math.min(totalSessionMin, late + early);
      const attendedMin = Math.max(0, totalSessionMin - missedMin);
      const quotite = attendedMin / totalSessionMin;

      const write = () => {
        indicateSaving();
        attendanceData[`${sid}_${sess}`] = Object.assign({
          status: 'R',
          lateMin: late,
          earlyMin: early,
          quotite: quotite
        }, whoStamp());
        saveToStorage();
        closePointageModal();
        renderTable();
      };

      if (isAdminStatus(existing)) {
        requireAdmin(`Ce pointage « ${existing} » a été validé par un administrateur : seul un administrateur peut le modifier.`, write);
        return;
      }
      write();
    }

    function toggleLegendBox() {
      document.getElementById('modalLegendBox').classList.toggle('hidden');
    }

    // -------------------------------------------------------------
    // AJOUT SÉANCES
    // -------------------------------------------------------------
    function openAddSessionModal() {
      if (roBlock()) return;
      if (!ensureCourseSelected()) return;
      document.getElementById('sessionDateInput').value = '';
      document.getElementById('datesPreviewTagBox').innerHTML = '';
      document.getElementById('addSessionModal').classList.remove('hidden');
    }

    function closeAddSessionModal() {
      document.getElementById('addSessionModal').classList.add('hidden');
    }

    // -------------------------------------------------------------
    // MODIFIER UNE SÉANCE (date et heures) : l'identifiant de la séance ne change pas, les pointages sont conservés
    // -------------------------------------------------------------
    function openEditSessionModal(sessionId) {
      if (!isLoggedAdmin()) return;   // réservé aux admins
      if (roBlock()) return;
      const sess = sessions.find(x => x.id === sessionId);
      if (!sess) return;
      const d = parseSessionDate(sess.date);
      const iso = d ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}` : '';
      const hhmm = t => { const m = String(t || '').match(/(\d{1,2}):(\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(t || ''); };
      document.getElementById('editSessionId').value = sess.id;
      document.getElementById('editSessionDate').value = iso;
      document.getElementById('editSessionStart').value = hhmm(sess.start);
      document.getElementById('editSessionEnd').value = hhmm(sess.end);
      document.getElementById('editSessionModal').classList.remove('hidden');
    }
    function closeEditSessionModal() {
      document.getElementById('editSessionModal').classList.add('hidden');
    }
    function saveEditedSession() {
      const sess = sessions.find(x => x.id === document.getElementById('editSessionId').value);
      if (!sess) { closeEditSessionModal(); return; }
      const iso = document.getElementById('editSessionDate').value;
      const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const start = document.getElementById('editSessionStart').value.trim();
      const end = document.getElementById('editSessionEnd').value.trim();
      if (!m) { alert("Choisissez une date valide."); return; }
      if (!/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) { alert("Les heures doivent être au format HH:MM (ex. 17:00)."); return; }
      if (timeToMin(end) <= timeToMin(start)) { alert("L'heure de fin doit être après l'heure de début."); return; }
      const newDate = normalizeSessionDate(`${parseInt(m[3], 10)}/${m[2]}/${m[1]}`);
      const clash = sessions.some(x => x.id !== sess.id && x.date === newDate && x.start === start && x.end === end);
      if (clash && !confirm("Une autre séance existe déjà à cette date et à ces heures. Enregistrer quand même ?")) return;
      indicateSaving();
      sess.date = newDate;
      sess.start = start;
      sess.end = end;
      sortSessions();
      saveToStorage();
      closeEditSessionModal();
      renderTable();
    }

    function confirmAddSessions() {
      const raw = document.getElementById('sessionDateInput').value;
      const start = document.getElementById('sessionStartInput').value || "17:00";
      const end = document.getElementById('sessionEndInput').value || "22:15";

      const parsedDates = parseContinuousDates(raw);

      if (parsedDates.length === 0) {
        alert("Veuillez saisir au moins une date.");
        return;
      }

      indicateSaving();
      const ts = Date.now();
      parsedDates.forEach((d, idx) => {
        sessions.push({
          id: `sess_${ts}_${idx}`,
          date: normalizeSessionDate(d),
          start: start,
          end: end
        });
      });

      sortSessions();
      saveToStorage();
      closeAddSessionModal();
      renderTable();
    }
    function sortStudents() {
  students.sort((a, b) => {
    const compNom = String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', { sensitivity: 'base' });
    if (compNom !== 0) return compNom;
    return String(a.prenom || '').localeCompare(String(b.prenom || ''), 'fr', { sensitivity: 'base' });
  });
}

    // -------------------------------------------------------------
    // CRUD ÉTUDIANTS (Ajouter, Modifier, Supprimer)
    // -------------------------------------------------------------
    function openAddStudentModal() {
      if (roBlock()) return;
      if (!ensureCourseSelected()) return;
      document.getElementById('editStudentId').value = '';
      document.getElementById('newStudentMatricule').value = '';
      document.getElementById('newStudentNom').value = '';
      document.getElementById('newStudentPrenom').value = '';
      document.getElementById('studentModalTitle').innerText = 'Ajouter un étudiant';
      document.getElementById('studentModalSubmitBtn').innerText = 'Ajouter';
      document.getElementById('addStudentModal').classList.remove('hidden');
    }

    function openEditStudentModal(studentId) {
      if (roBlock()) return;
      const std = students.find(s => s.id === studentId);
      if (!std) return;
      document.getElementById('editStudentId').value = std.id;
      document.getElementById('newStudentMatricule').value = std.matricule || '';
      document.getElementById('newStudentNom').value = std.nom || '';
      document.getElementById('newStudentPrenom').value = std.prenom || '';
      document.getElementById('studentModalTitle').innerText = "Modifier l'étudiant";
      document.getElementById('studentModalSubmitBtn').innerText = 'Enregistrer';
      document.getElementById('addStudentModal').classList.remove('hidden');
    }

    function closeAddStudentModal() {
      document.getElementById('addStudentModal').classList.add('hidden');
    }

  function confirmAddStudent() {
  const editId = document.getElementById('editStudentId').value;
  const matricule = document.getElementById('newStudentMatricule').value.trim();
  const nom = document.getElementById('newStudentNom').value.trim();
  const prenom = document.getElementById('newStudentPrenom').value.trim();

  if (!nom) {
    alert("Veuillez indiquer au minimum le nom de l'étudiant.");
    return;
  }

  indicateSaving();
  if (editId) {
    // Modification
    const idx = students.findIndex(s => s.id === editId);
    if (idx !== -1) {
      students[idx].matricule = matricule;
      students[idx].nom = nom;
      students[idx].prenom = prenom;
    }
  } else {
    // Ajout
    students.push({
      id: `std_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      matricule: matricule,
      nom: nom,
      prenom: prenom
    });
  }

  // Tri automatique par ordre alphabétique
  sortStudents();

  saveToStorage();
  closeAddStudentModal();
  renderTable();
}

    function deleteStudent(studentId) {
      if (roBlock()) return;
      const std = students.find(s => s.id === studentId);
      if (!std) return;

      const confirmMsg = `Supprimer l'étudiant « ${std.nom.toUpperCase()} ${std.prenom} » ?\n\nCette action supprimera également ses pointages et ses points enregistrés pour ce cours.`;
      if (!confirm(confirmMsg)) return;

      indicateSaving();
      // Retirer l'étudiant de la liste
      students = students.filter(s => s.id !== studentId);
      delete abandonedStudents[studentId];
      delete grades[studentId];
      delete aaGrades[studentId];
      delete studentNotes[studentId];

      // Nettoyer ses pointages
      const prefix = `${studentId}_`;
      Object.keys(attendanceData).forEach(key => {
        if (key.startsWith(prefix)) {
          delete attendanceData[key];
        }
      });

      saveToStorage();
      renderTable();
    }

