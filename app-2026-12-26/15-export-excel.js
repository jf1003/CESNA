    // -------------------------------------------------------------
    // EXPORT COMPLET EXCEL : PRÉSENCES + FICHIER DONNÉES
    // -------------------------------------------------------------
    const EXPORT_TITLE = "CESNa - Liste de présences";
    const PERIOD_MINUTES = 50;   // 1 période = 50 minutes (la pause n'est pas une période : 17:00-22:15 = 6 p)

    function timeToMin(t) {
      const m = String(t || '').match(/(\d{1,2}):(\d{2})/);
      return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
    }

    // Nombre de périodes d'une séance (null si les heures sont illisibles)
    function sessionPeriods(sess) {
      const a = timeToMin(sess.start), b = timeToMin(sess.end);
      if (a === null || b === null || b <= a) return null;
      return Math.floor((b - a) / PERIOD_MINUTES);
    }

    function fmtShortDate(d) {
      const m = String(d || '').match(/(\d{1,2})\/(\d{1,2})/);
      return m ? `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}` : String(d || '');
    }

    function fmtIsoToFr(iso) {
      const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
    }

    function buildAttendanceWorkbook(ExcelJS, ctx, logoDataUrl) {
      const {students, sessions, attendanceData, abandonedStudents, adminMetadata: meta, courseTitle, rate, avgText} = ctx;
      const isGiven = ctx.isGiven || (() => true);   // séance déjà donnée ?
      const wb = new ExcelJS.Workbook();
      wb.creator = "CESNa";
      wb.created = new Date();

      const ws = wb.addWorksheet("Liste de présences", {views: [{showGridLines: false}]});
      const N = Math.max(sessions.length, 12);
      const FIRST = 3, LAST = 2 + N;
      const thin = {style: 'thin', color: {argb: 'FF000000'}};
      const border = {top: thin, left: thin, bottom: thin, right: thin};
      const GRAY = 'FFC0C0C0', LGRAY = 'FFEDEDED', DGRAY = 'FFA6A6A6';
      const fill = argb => ({type: 'pattern', pattern: 'solid', fgColor: {argb}});

      ws.getColumn(1).width = 6;
      ws.getColumn(2).width = 34;
      for (let c = FIRST; c <= LAST; c++) ws.getColumn(c).width = 6.3;

      function block(r1, c1, r2, c2, value, o) {
        o = o || {};
        if (r1 !== r2 || c1 !== c2) ws.mergeCells(r1, c1, r2, c2);
        for (let r = r1; r <= r2; r++) {
          for (let c = c1; c <= c2; c++) {
            const cell = ws.getCell(r, c);
            if (o.border !== false) cell.border = border;
            if (o.fill) cell.fill = o.fill;
            if (o.font) cell.font = o.font;
            cell.alignment = o.alignment || {vertical: 'middle'};
          }
        }
        ws.getCell(r1, c1).value = value;
      }
      const bold = {bold: true};
      const left = {vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true};
      const center = {vertical: 'middle', horizontal: 'center'};

      block(1, 2, 1, LAST, EXPORT_TITLE, {font: {bold: true, size: 13}, alignment: {vertical: 'middle', indent: 1}, border: false});
      for (let c = 2; c <= LAST; c++) ws.getCell(1, c).border = {bottom: thin};
      ws.getRow(1).height = 24;

      const formation = meta.intituleUE || courseTitle || '';
      const classe = `${meta.section || ''}${meta.academicYear ? '  ' + meta.academicYear : ''}`;
      const VAL_END = LAST - 5;
      const lines = Math.max(1, Math.ceil(formation.length / 42));
      block(2, 2, 2, 2, "Formation", {fill: fill(GRAY), font: bold, alignment: left});
      block(2, 3, 2, VAL_END, formation, {alignment: left});
      block(3, 2, 3, 2, "Code UE", {fill: fill(GRAY), font: bold, alignment: left});
      block(3, 3, 3, VAL_END, meta.codeUE || '', {alignment: left});
      block(4, 2, 4, 2, "Classe", {fill: fill(GRAY), font: bold, alignment: left});
      block(4, 3, 4, VAL_END, classe, {alignment: left});
      block(5, 2, 5, 2, "Professeur", {fill: fill(GRAY), font: bold, alignment: left});
      block(5, 3, 5, VAL_END, meta.teacher || '', {alignment: left});

      [["Début", meta.dateDebut, 2], ["1/10è", meta.date110, 3], ["5/10è", meta.date510, 4], ["Fin", meta.dateFin, 5]]
        .forEach(([lab, val, row]) => {
          block(row, LAST - 3, row, LAST - 2, lab, {fill: fill(GRAY), font: bold, alignment: left});
          block(row, LAST - 1, row, LAST, fmtIsoToFr(val), {alignment: center});
        });
      for (let r = 2; r <= 5; r++) ws.getRow(r).height = 21;
      ws.getRow(2).height = Math.max(21, lines * 15 + 6);

      if (logoDataUrl) {
        try {
          const imgId = wb.addImage({base64: logoDataUrl, extension: 'png'});
          ws.addImage(imgId, {tl: {col: 0.1, row: 0.15}, ext: {width: 54, height: 54}});
        } catch (e) { /* le logo est facultatif */ }
      }

      const HEAD = 7;
      block(HEAD, 1, HEAD, 1, "N°", {fill: fill(GRAY), font: bold, alignment: center});
      block(HEAD, 2, HEAD, 2, "Nom & Prénom", {fill: fill(GRAY), font: bold, alignment: left});
      for (let i = 0; i < N; i++) {
        const sess = sessions[i];
        block(HEAD, FIRST + i, HEAD, FIRST + i, sess ? fmtShortDate(sess.date) : '', {fill: fill(GRAY), font: {bold: true, size: 10}, alignment: center});
      }
      ws.getRow(HEAD).height = 20;

      // Heures de chaque séance + nombre de périodes (contrôle des heures données par les profs)
      const SUB = 'FFE2E2E2';
      const subFont = {bold: true, size: 9};
      const timeRows = [
        [HEAD + 1, "Heure de début", sess => sess.start || ''],
        [HEAD + 2, "Heure de fin", sess => sess.end || ''],
        [HEAD + 3, `Périodes (1 p = ${PERIOD_MINUTES} min)`, sess => { const n = sessionPeriods(sess); return n === null ? '' : n; }]
      ];
      timeRows.forEach(([r, label, getVal]) => {
        block(r, 1, r, 2, label, {fill: fill(SUB), font: subFont, alignment: {vertical: 'middle', horizontal: 'left', indent: 1}});
        for (let i = 0; i < N; i++) {
          const sess = sessions[i];
          block(r, FIRST + i, r, FIRST + i, sess ? getVal(sess) : '', {fill: fill(SUB), font: {size: 9, bold: r === HEAD + 3}, alignment: center});
        }
        ws.getRow(r).height = 15;
      });
      const BODY = HEAD + 4;   // première ligne d'étudiant

      students.forEach((std, idx) => {
        const r = BODY + idx;
        const zebra = idx % 2 === 1 ? fill(LGRAY) : null;
        const name = `${(std.nom || '').toUpperCase()} ${std.prenom || ''}`.trim() + (abandonedStudents[std.id] ? ' [Abandon]' : '');
        block(r, 1, r, 1, idx + 1, {fill: zebra, alignment: center});
        block(r, 2, r, 2, name, {fill: zebra, alignment: {vertical: 'middle', horizontal: 'left', indent: 1}});
        for (let i = 0; i < N; i++) {
          const sess = sessions[i];
          const rec = sess ? attendanceData[`${std.id}_${sess.id}`] : null;
          let val = '';
          if (rec && rec.status && rec.status !== '?') val = rec.status;
          block(r, FIRST + i, r, FIRST + i, val, {fill: zebra, alignment: center});
          if (rec && rec.status === 'R' && (rec.lateMin > 0 || rec.earlyMin > 0)) {
            ws.getCell(r, FIRST + i).note = `Retard : +${rec.lateMin || 0} min / Départ anticipé : -${rec.earlyMin || 0} min`;
          }
        }
        ws.getRow(r).height = 17;
      });

      const NB = BODY + students.length;
      block(NB, 1, NB, 2, "Nb de présents", {fill: fill(DGRAY), font: bold, alignment: {vertical: 'middle', horizontal: 'center'}});
      for (let i = 0; i < N; i++) {
        const sess = sessions[i];
        let val = '';
        if (sess) {
          let encoded = 0, present = 0;
          students.forEach(std => {
            const rec = attendanceData[`${std.id}_${sess.id}`];
            if (rec && rec.status && rec.status !== '?') {
              encoded++;
              if (rec.status === 'P' || rec.status === 'R') present++;
            }
          });
          if (encoded > 0) val = present;
        }
        block(NB, FIRST + i, NB, FIRST + i, val, {fill: fill(DGRAY), font: bold, alignment: center});
      }
      ws.getRow(NB).height = 19;

      const SIG = NB + 1;
      block(SIG, 1, SIG, 2, "Signatures", {fill: fill(DGRAY), font: bold, alignment: {vertical: 'middle', horizontal: 'center'}});
      for (let i = 0; i < N; i++) block(SIG, FIRST + i, SIG, FIRST + i, '', {});
      ws.getRow(SIG).height = 62;

      // Total des périodes déjà données (séances passées) par rapport au volume prévu
      let givenP = 0, plannedP = 0, givenS = 0;
      sessions.forEach(sess => {
        const n = sessionPeriods(sess);
        if (n === null) return;
        plannedP += n;
        if (isGiven(sess)) { givenP += n; givenS++; }
      });
      const SUM = SIG + 2;
      block(SUM, 1, SUM, LAST,
        `Périodes données à ce jour : ${givenP} p (${givenS} séance${givenS > 1 ? 's' : ''})  ·  Périodes encodées au total : ${plannedP} p` +
        (meta.periods ? `  ·  Volume prévu pour l'UE : ${meta.periods}` : ''),
        {font: {bold: true, size: 10}, alignment: {vertical: 'middle', horizontal: 'left', indent: 1}, border: false});
      ws.getRow(SUM).height = 20;

      const LEG = SIG + 4;
      block(LEG, 1, LEG, LAST, "P = Présent  ·  M = À distance  ·  R = Arrivée tardive / départ anticipé  ·  A = Absent  ·  T = Inscription tardive (non pénalisante)  ·  D = Dispensé  ·  CM = Certificat médical (non pénalisant)  ·  E = Absence enseignant  ·  J = Absence justifiée",
        {font: {italic: true, size: 8}, alignment: {vertical: 'middle', horizontal: 'left'}, border: false});

      ws.views = [{state: 'frozen', xSplit: 2, ySplit: HEAD + 3, showGridLines: false}];
      ws.pageSetup = {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        margins: {left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3},
        printTitlesRow: `${HEAD}:${HEAD + 3}`
      };
      ws.pageSetup.printArea = `A1:${ws.getColumn(LAST).letter}${LEG}`;
      ws.headerFooter = {oddFooter: `&L&8${EXPORT_TITLE}&C&8Page &P / &N&R&8Imprimé le &D`};

      // ================= FEUILLE 2 : FICHE DONNÉES =================
      const wd = wb.addWorksheet("Fiche Données", {views: [{showGridLines: false}]});
      wd.columns = [{width: 34}, {width: 26}, {width: 26}, {width: 18}, {width: 12}];
      const titleRow = wd.addRow(["FICHE DE DONNÉES DE L'ACTIVITÉ D'APPRENTISSAGE"]);
      titleRow.font = {bold: true, size: 13};
      wd.addRow([]);
      const kv = [
        ["Établissement", "Centre d'Enseignement Supérieur Namurois (CESNa)"],
        ["Année académique", meta.academicYear || "-"],
        ["Section / Orientation", meta.section || "-"],
        ["Code de l'UE", meta.codeUE || "-"],
        ["Intitulé de l'UE", meta.intituleUE || "-"],
        ["Intitulé du cours (AA)", courseTitle || "-"],
        ["Enseignant responsable", meta.teacher || "-"],
        ["Volume horaire (périodes)", meta.periods || "-"],
        ["Début de l'UE", fmtIsoToFr(meta.dateDebut) || "-"],
        ["1/10è", fmtIsoToFr(meta.date110) || "-"],
        ["5/10è", fmtIsoToFr(meta.date510) || "-"],
        ["Fin de l'UE", fmtIsoToFr(meta.dateFin) || "-"],
        ["Nombre d'étudiants inscrits", students.length],
        ["Nombre d'abandons déclarés", Object.values(abandonedStudents).filter(Boolean).length],
        ["Nombre de séances", sessions.length],
        ["Périodes données à ce jour", `${givenP} p (séances passées)`],
        ["Périodes encodées au total", `${plannedP} p (toutes les séances)`],
        ["Moyenne générale de présence", avgText || ""],
        ["Date d'exportation", new Date().toLocaleString('fr-BE')]
      ];
      kv.forEach(([k, v]) => {
        const row = wd.addRow([k, v]);
        row.getCell(1).font = bold;
        row.getCell(1).fill = fill(LGRAY);
        row.getCell(1).border = border;
        row.getCell(2).border = border;
        row.getCell(2).alignment = {horizontal: 'left', wrapText: true};
      });

      wd.addRow([]);
      const h1 = wd.addRow(["Détail par étudiant"]); h1.font = {bold: true, size: 11};
      const hs = wd.addRow(["Nom", "Prénom", "Taux de présence", "Abandon"]);
      hs.eachCell(c => { c.font = bold; c.fill = fill(GRAY); c.border = border; });
      students.forEach((s, idx) => {
        const row = wd.addRow([(s.nom || '').toUpperCase(), s.prenom || '', fmtRate(rate(s.id)), abandonedStudents[s.id] ? "OUI" : "NON"]);
        row.eachCell({includeEmpty: true}, (c, n) => { if (n <= 4) c.border = border; });
      });

      wd.addRow([]);
      const h2 = wd.addRow(["Séances"]); h2.font = {bold: true, size: 11};
      const hq = wd.addRow(["Date", "Début", "Fin", "Périodes"]);
      hq.eachCell(c => { c.font = bold; c.fill = fill(GRAY); c.border = border; });
      sessions.forEach(sess => {
        const np = sessionPeriods(sess);
        const row = wd.addRow([sess.date, sess.start, sess.end, np === null ? '' : np]);
        row.eachCell({includeEmpty: true}, (c, n) => { if (n <= 4) c.border = border; });
      });

      wd.pageSetup = {paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: {left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3}};
      return wb;
    }

    function getLogoPng() {
      return new Promise(resolve => {
        try {
          const svg = document.querySelector('header svg');
          if (!svg) return resolve('');
          const clone = svg.cloneNode(true);
          clone.setAttribute('width', '450');
          clone.setAttribute('height', '450');
          const xml = new XMLSerializer().serializeToString(clone);
          const img = new Image();
          const timer = setTimeout(() => resolve(''), 2000);
          img.onload = () => {
            try {
              const cv = document.createElement('canvas');
              cv.width = 300; cv.height = 300;
              const cx = cv.getContext('2d');
              cx.fillStyle = '#ffffff';
              cx.fillRect(0, 0, 300, 300);
              cx.drawImage(img, 0, 0, 300, 300);
              clearTimeout(timer);
              resolve(cv.toDataURL('image/png'));
            } catch (e) { clearTimeout(timer); resolve(''); }
          };
          img.onerror = () => { clearTimeout(timer); resolve(''); };
          img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
        } catch (e) { resolve(''); }
      });
    }

    async function exportToExcel() {
      if (!ensureCourseSelected()) return;
      if (students.length === 0) {
        alert("Aucun étudiant à exporter.");
        return;
      }
      if (typeof ExcelJS === 'undefined') {
        alert("La bibliothèque d'export (ExcelJS) n'a pas pu être chargée. Vérifiez votre connexion internet et rechargez la page.");
        return;
      }
      try {
        const logo = await getLogoPng();
        const wb = buildAttendanceWorkbook(ExcelJS, {
          students, sessions, attendanceData, abandonedStudents, adminMetadata, courseTitle,
          rate: calculateStudentRate,
          avgText: document.getElementById('statAveragePresence').innerText,
          // une séance est « donnée » si sa date est passée (ou si elle a déjà été pointée aujourd'hui)
          isGiven: (sess) => isSessionRealised(sess, students.some(st => {
            const r = attendanceData[`${st.id}_${sess.id}`];
            return r && r.status && r.status !== '?';
          }))
        }, logo);

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new Blob([buffer], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        const cleanTitle = (courseTitle ? courseTitle.replace(/[^a-z0-9_-]/gi, '_') : 'CESNa_Pointage_Donnees');
        const filename = `${cleanTitle}_${new Date().toISOString().slice(0, 10)}.xlsx`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } catch (err) {
        console.error(err);
        alert("Erreur lors de la génération du fichier Excel : " + err.message);
      }
    }

