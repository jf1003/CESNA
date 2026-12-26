    // -------------------------------------------------------------
    // IMPORT EXCEL AVEC EXTRACTION DES DONNÉES DE COURS & ÉTUDIANTS
    // -------------------------------------------------------------
    function openImportModal() {
      if (roBlock()) return;
      if (!ensureCourseSelected()) return;
      document.getElementById('pasteStudentListInput').value = '';
      document.getElementById('importModal').classList.remove('hidden');
    }

    function closeImportModal() {
      document.getElementById('importModal').classList.add('hidden');
    }

    // Ajoute un étudiant, ou complète celui qui existe déjà (même matricule, ou même nom + prénom) : relancer
    // l'import avec une liste à jour ne crée donc pas de doublons. Retour : 'added' | 'updated' | 'same'
    function addOrUpdateStudent(nom, prenom, matricule) {
      const cand = {nom, prenom, matricule};
      const ex = students.find(s => sameStudent(s, cand));
      if (!ex) {
        students.push({
          id: `std_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          matricule: matricule,
          nom: nom,
          prenom: prenom
        });
        return 'added';
      }
      if (matricule && !String(ex.matricule || '').trim()) { ex.matricule = matricule; return 'updated'; }
      return 'same';
    }

    // Glisser-déposer d'un fichier Excel : dans la fenêtre d'import, ou directement sur le registre de présences
    function isSpreadsheetFile(f) {
      return !!f && /\.(xlsx|xls|csv)$/i.test(f.name || '');
    }
    function initExcelDrop() {
      const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
      const zone = document.getElementById('excelDropZone');
      if (zone) {
        zone.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); zone.classList.add('bg-emerald-100'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('bg-emerald-100'));
        zone.addEventListener('drop', e => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          zone.classList.remove('bg-emerald-100');
          const f = e.dataTransfer.files && e.dataTransfer.files[0];
          if (!isSpreadsheetFile(f)) { alert("Déposez un fichier Excel (.xlsx, .xls) ou .csv."); return; }
          handleExcelFile({target: {files: [f], value: ''}});
        });
      }
      const reg = document.getElementById('viewPointages');
      if (reg) {
        reg.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
        reg.addEventListener('drop', e => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          const f = e.dataTransfer.files && e.dataTransfer.files[0];
          if (!isSpreadsheetFile(f)) return;
          if (!ensureCourseSelected()) return;
          if (!confirm(`Importer « ${f.name} » dans ce cours ?\n(les étudiants déjà présents ne sont pas dupliqués)`)) return;
          handleExcelFile({target: {files: [f], value: ''}});
        });
      }
    }
    initExcelDrop();

    function handleExcelFile(event) {
      const file = event.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, {type: 'array'});
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(firstSheet, {header: 1, defval: ""});

          let extractedMetaCount = 0;
          let addedStudentsCount = 0;
          let updatedStudentsCount = 0;
          let sameStudentsCount = 0;

          rows.slice(0, 15).forEach(row => {
            const rowText = row.map(c => String(c).trim()).join(" ");

            const yearMatch = rowText.match(/20\d{2}[-/]20\d{2}|20\d{2}/);
            if (yearMatch && !adminMetadata.academicYear) {
              adminMetadata.academicYear = yearMatch[0];
              extractedMetaCount++;
            }

            row.forEach((cell, idx) => {
              const str = String(cell).trim();
              if (/^(ue|code\s*ue|code)\s*:/i.test(str) && row[idx + 1]) {
                adminMetadata.codeUE = String(row[idx + 1]).trim();
                extractedMetaCount++;
              }
              if (/^(cours|intitulé|matière)\s*:/i.test(str) && row[idx + 1]) {
                courseTitle = String(row[idx + 1]).trim();
                document.getElementById('courseTitleInput').value = courseTitle;
                extractedMetaCount++;
              }
              if (/^(enseignant|professeur|prof)\s*:/i.test(str) && row[idx + 1]) {
                adminMetadata.teacher = String(row[idx + 1]).trim();
                extractedMetaCount++;
              }
              if (/^(périodes|période|heures)\s*:/i.test(str) && row[idx + 1]) {
                adminMetadata.periods = String(row[idx + 1]).trim();
                extractedMetaCount++;
              }
            });
          });

          let colIdxMatricule = -1;
          let matExplicit = false;
          let colIdxNom = 0;
          let colIdxPrenom = 1;
          let dataStartRow = 0;

          for (let r = 0; r < Math.min(rows.length, 15); r++) {
            const row = rows[r];
            row.forEach((cell, cIdx) => {
              const val = String(cell).toLowerCase().trim();
              if (val.includes("matricule") || val === "noinit") { colIdxMatricule = cIdx; matExplicit = true; }
              else if ((val.includes("n°") || val === "id") && !matExplicit) colIdxMatricule = cIdx;
              if (val === "nom" || val === "nometud" || val.includes("nom de famille")) colIdxNom = cIdx;
              if (val === "prénom" || val === "prenom" || val === "préetud" || val === "preetud") colIdxPrenom = cIdx;
            });
            if (colIdxNom !== -1 && colIdxPrenom !== -1 && (rows[r].some(c => String(c).toLowerCase().includes('nom')))) {
              dataStartRow = r + 1;
              break;
            }
          }

          for (let r = dataStartRow; r < rows.length; r++) {
            const row = rows[r];
            if (!row || row.length === 0) continue;

            const nom = String(row[colIdxNom] || '').trim();
            const prenom = String(row[colIdxPrenom] || '').trim();
            const matricule = colIdxMatricule !== -1 ? String(row[colIdxMatricule] || '').trim() : '';

            if (nom && !nom.toLowerCase().includes('total') && !nom.toLowerCase().includes('nom')) {
              const res = addOrUpdateStudent(nom, prenom, matricule);
              if (res === 'added') addedStudentsCount++;
              else if (res === 'updated') updatedStudentsCount++;
              else sameStudentsCount++;
            }
          }

          sortStudents();
          syncMetadataInputs();
          indicateSaving();
          saveToStorage();
          closeImportModal();
          renderTable();
          alert(`Importation réussie !\n• ${addedStudentsCount} étudiant(s) ajouté(s)` +
            (updatedStudentsCount ? `\n• ${updatedStudentsCount} étudiant(s) complété(s) (matricule)` : '') +
            (sameStudentsCount ? `\n• ${sameStudentsCount} déjà présent(s) (ignorés)` : '') +
            `\n• Informations administratives du cours mises à jour.`);
        } catch (err) {
          console.error(err);
          alert("Erreur lors de la lecture du fichier Excel.");
        }
      };
      reader.readAsArrayBuffer(file);
      event.target.value = "";
    }

    function confirmImportList() {
      const text = document.getElementById('pasteStudentListInput').value;
      if (!text.trim()) {
        alert("Veuillez coller au moins un nom d'étudiant.");
        return;
      }

      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      let added = 0;

      lines.forEach(line => {
        const parts = line.split(/[\t\s]+/);
        let mat = "";
        let nom = "";
        let prenom = "";

        if (parts.length >= 3 && /^\d+|^[A-Z]\d+/.test(parts[0])) {
          mat = parts[0];
          nom = parts[1];
          prenom = parts.slice(2).join(" ");
        } else {
          nom = parts[0] || "";
          prenom = parts.slice(1).join(" ") || "";
        }

        if (nom) {
          if (addOrUpdateStudent(nom, prenom, mat) === 'added') added++;
        }
      });

     sortStudents();
      indicateSaving();
      saveToStorage();
      closeImportModal();
      renderTable();
    }

