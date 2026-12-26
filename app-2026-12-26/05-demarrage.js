    // -------------------------------------------------------------
    // INITIALISATION & SAUVEGARDE AUTOMATIQUE
    // -------------------------------------------------------------
    window.addEventListener('DOMContentLoaded', () => {
      courses = loadCoursesLocal();
      buildCourseSelector();
      initLogin();
      migrateLegacyData();
      resetInMemoryData();
      updateCourseUI();
      renderTable();
    });

