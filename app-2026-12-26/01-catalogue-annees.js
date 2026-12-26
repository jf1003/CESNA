    let currentView = 'pointages';      // 'pointages' | 'points' (déclaré en tête pour éviter la zone morte temporelle)
    // -------------------------------------------------------------
    // LISTE OFFICIELLE DES COURS CESNa AVEC DONNÉES ADMINISTRATIVES
    // -------------------------------------------------------------
    const OFFICIAL_COURSES = [
      // --- SECTION : SOINS ET ESTHÉTIQUE ---
      {
        id: "ue_258_1_a_french_manucure",
        section: "Esthétique",
        bloc: "Esthétique",
        codeUE: "258-1-A",
        intituleUE: "« French manucure », capsules et façonnage en gel",
        titre: "« French manucure », capsules et façonnage en gel",
        enseignant: "À définir",
        periodes: "40p"
      },
      {
        id: "ue_259_1_a_french_pedicure",
        section: "Esthétique",
        bloc: "Esthétique",
        codeUE: "259-1-A",
        intituleUE: "« French pédicure » et façonnage en gel",
        titre: "« French pédicure » et façonnage en gel",
        enseignant: "À définir",
        periodes: "40p"
      },
      {
        id: "ue_260_1_a_soins_visage",
        section: "Esthétique",
        bloc: "Esthétique",
        codeUE: "260-1-A",
        intituleUE: "Soins spécifiques du visage",
        titre: "Soins spécifiques du visage",
        enseignant: "À définir",
        periodes: "100p"
      },
      {
        id: "ue_261_1_a_maquillage",
        section: "Esthétique",
        bloc: "Esthétique",
        codeUE: "261-1-A",
        intituleUE: "Maquillage du soir et semi-permanent, participation à la politique commerciale de l’institut",
        titre: "Maquillage du soir et semi-permanent, participation à la politique commerciale de l’institut",
        enseignant: "À définir",
        periodes: "120p"
      },
      {
        id: "ue_268_1_a_soin_corps",
        section: "Esthétique",
        bloc: "Esthétique",
        codeUE: "268-1-A",
        intituleUE: "Soin de beauté du corps",
        titre: "Soin de beauté du corps",
        enseignant: "À définir",
        periodes: "100p"
      },

      // --- SECTION : BACHELIER EN E-BUSINESS ---
      {
        id: "ue_345_1_a_marketing",
        section: "Bachelier en E-Business",
        bloc: "Bloc 1",
        codeUE: "345-1-A",
        intituleUE: "Principes de base du marketing",
        titre: "Principes de base du marketing",
        enseignant: "À définir",
        periodes: "80p"
      },
      {
        id: "ue_346_1_a_economie",
        section: "Bachelier en E-Business",
        bloc: "Bloc 1",
        codeUE: "346-1-A",
        intituleUE: "Faits et institutions économiques",
        titre: "Faits et institutions économiques",
        enseignant: "À définir",
        periodes: "60p"
      },
      {
        id: "ue_348_1_a_management",
        section: "Bachelier en E-Business",
        bloc: "Bloc 1",
        codeUE: "348-1-A",
        intituleUE: "Organisation des entreprises et éléments de management",
        titre: "Organisation des entreprises et éléments de management",
        enseignant: "À définir",
        periodes: "40p"
      },
      {
        id: "ue_349_1_a_statistique",
        section: "Bachelier en E-Business",
        bloc: "Bloc 1",
        codeUE: "349-1-A",
        intituleUE: "Éléments de statistique",
        titre: "Éléments de statistique",
        enseignant: "À définir",
        periodes: "40p"
      },
      {
        id: "ue_353_1_a_principes_ebusiness",
        section: "Bachelier en E-Business",
        bloc: "Bloc 1",
        codeUE: "353-1-A",
        intituleUE: "Principes de l’e-business",
        titre: "Principes de l’e-business",
        enseignant: "À définir",
        periodes: "70p"
      },
      {
        id: "ue_354_1_a_ecommerce",
        section: "Bachelier en E-Business",
        bloc: "Bloc 2",
        codeUE: "354-1-A",
        intituleUE: "E-commerce",
        titre: "E-commerce",
        enseignant: "À définir",
        periodes: "90p"
      },
      {
        id: "ue_355_1_a_legislation_commerce",
        section: "Bachelier en E-Business",
        bloc: "Bloc 2",
        codeUE: "355-1-A",
        intituleUE: "Éléments de législation appliquée au commerce",
        titre: "Éléments de législation appliquée au commerce",
        enseignant: "À définir",
        periodes: "60p"
      },
      {
        id: "ue_356_1_a_edroit",
        section: "Bachelier en E-Business",
        bloc: "Bloc 3",
        codeUE: "356-1-A",
        intituleUE: "Éléments de e-droit",
        titre: "Éléments de e-droit",
        enseignant: "À définir",
        periodes: "60p"
      },
      {
        id: "ue_358_1_a_analyse_fonctionnelle",
        section: "Bachelier en E-Business",
        bloc: "Bloc 2",
        codeUE: "358-1-A",
        intituleUE: "Analyse fonctionnelle appliquée à l’e-business",
        titre: "Analyse fonctionnelle appliquée à l’e-business",
        enseignant: "À définir",
        periodes: "40p"
      },
      {
        id: "ue_366_1_a_mktg_stats_ebusiness",
        section: "Bachelier en E-Business",
        bloc: "Bloc 2",
        codeUE: "366-1-A",
        intituleUE: "Techniques marketing et statistiques appliquées à l’e-business",
        titre: "Techniques marketing et statistiques appliquées à l’e-business",
        enseignant: "À définir",
        periodes: "80p"
      },
      {
        id: "ue_368_1_a_supply_chain",
        section: "Bachelier en E-Business",
        bloc: "Bloc 3",
        codeUE: "368-1-A",
        intituleUE: "Supply chain et e-logistique",
        titre: "Supply chain et e-logistique",
        enseignant: "À définir",
        periodes: "100p"
      },
      {
        id: "ue_371_1_a_langue_ue4",
        section: "Bachelier en E-Business",
        bloc: "Bloc 2",
        codeUE: "371-1-A",
        intituleUE: "Langue en situation appliquée à l’enseignement supérieur - UE 4",
        titre: "Langue en situation appliquée à l’enseignement supérieur - UE 4",
        enseignant: "À définir",
        periodes: "80p"
      },
      {
        id: "ue_372_1_a_langue_ue5",
        section: "Bachelier en E-Business",
        bloc: "Bloc 3",
        codeUE: "372-1-A",
        intituleUE: "Langue en situation appliquée à l’enseignement supérieur - UE 5",
        titre: "Langue en situation appliquée à l’enseignement supérieur - UE 5",
        enseignant: "À définir",
        periodes: "80p"
      },
      {
        id: "ue_374_1_a_activites_pro",
        section: "Bachelier en E-Business",
        bloc: "Bloc 3",
        codeUE: "374-1-A",
        intituleUE: "Bachelier en e-business : Activités professionnelles de formation",
        titre: "Bachelier en e-business : Activités professionnelles de formation",
        enseignant: "À définir",
        periodes: "20p"
      },
      {
        id: "ue_376_1_a_comm_pro",
        section: "Bachelier en E-Business",
        bloc: "Bloc 1",
        codeUE: "376-1-A",
        intituleUE: "Techniques de communication professionnelle",
        titre: "Techniques de communication professionnelle",
        enseignant: "À définir",
        periodes: "70p"
      }
    ];

    // -------------------------------------------------------------
    // ANNÉES SCOLAIRES
    //  - 2026-2027 = année d'origine : ses données restent dans les collections d'origine (registres, catalogue_ue, locaux), inchangées
    //  - les années suivantes sont rangées à part : annees/{année}/registres, annees/{année}/catalogue_ue, annees/{année}/locaux
    //  - annees/_config : { active: "année en cours", years: { "2027-2028": {status: "creation" | "prepa" | ...} } }
    //  - enseignants et annuaire sont communs à toutes les années
    // -------------------------------------------------------------
    const LEGACY_YEAR = "2026-2027";
    const YEAR_KEY = "CESNA_YEAR";
    const YEARS_COLLECTION = "annees";
    let YEAR = LEGACY_YEAR;
    try { const y = localStorage.getItem(YEAR_KEY); if (/^20\d{2}-20\d{2}$/.test(y || '')) YEAR = y; } catch (e) { /* ignoré */ }
    const YEAR_SUFFIX = YEAR === LEGACY_YEAR ? "" : "__" + YEAR;   // suffixe des clés localStorage
    let YEAR_RO = false;                                            // année archivée : lecture seule
    let YEAR_CFG = {active: LEGACY_YEAR, years: {}};

    // Données principales en mémoire
    let courseTitle = "";
    let adminMetadata = {
      academicYear: YEAR,
      section: "Bachelier en Informatique de gestion",
      codeUE: "",
      intituleUE: "",
      teacher: "",
      periods: ""
    };

    let students = []; // { id, matricule, nom, prenom }
    let sessions = []; // { id, date, start, end }
    let attendanceData = {}; // "studentId_sessionId": { status, lateMin, earlyMin, quotite }
    let abandonedStudents = {}; // "studentId": true
    let aaGrades = {};   // "studentId": { a1:[...], n1, a2:[...], n2 } : acquis d'apprentissage et notes
    let grades = {}; // "studentId": { p1, c1, p2, c2 } : points et commentaires des 2 sessions

    let currentCell = {studentId: null, sessionId: null};

    // Ancienne clé unique (V2) : conservée uniquement pour migrer les données existantes
    const LEGACY_STORAGE_KEY = "CESNA_PRESENCES_DATA_V2";
    // Nouvelle clé : une sauvegarde distincte PAR UE
    const STORAGE_PREFIX = "CESNA_PRESENCES_V3_";
    let currentCourseId = null; // aucun cours choisi à l'arrivée sur le site
    let lastSavedAt = "";       // horodatage de la dernière version connue (local ou distante)

