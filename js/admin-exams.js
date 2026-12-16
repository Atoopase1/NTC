// ============================================
// PREPTRACK - Admin Scheduled Exams Logic
// ============================================

document.addEventListener('DOMContentLoaded', async () => {
  if (!window.supaDB || !window.supaAuth) return;

  // Protect route: Quick local check first, then verify with server access context
  const quickAdmin = (localStorage.getItem('preptrack_is_admin') || localStorage.getItem('ntc_is_admin')) === 'true';
  const quickRole = localStorage.getItem('preptrack_user_role');
  const quickLecturer = quickRole === 'lecturer' || localStorage.getItem('preptrack_is_lecturer') === 'true';
  const quickTa = localStorage.getItem('preptrack_is_ta') === 'true' || localStorage.getItem('ntc_is_ta') === 'true';
  if (!quickAdmin && !quickLecturer && !quickTa) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  let accessContext = await window.supaAuth.getUserAccessContext();
  if (!accessContext.user || accessContext.isBlocked || accessContext.isSuspended) {
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('login.html') : 'login.html');
    return;
  }

  const taResCourses = (accessContext.taCourses || []).filter(c => c.can_view_results || c.can_edit_results);
  const taEditCourses = taResCourses.filter(c => c.can_edit_results);
  const isScopedTA = Boolean(
    accessContext.isTA &&
    taResCourses.length > 0 &&
    !accessContext.isSuperAdmin &&
    !accessContext.isAdmin &&
    !accessContext.isLecturer
  );

  const canManageExams = accessContext.isSuperAdmin ||
    accessContext.isLecturer ||
    isScopedTA ||
    (accessContext.isAdmin && (window.hasAdminPermission ? window.hasAdminPermission('manage_exams') : true));

  if (!canManageExams) {
    alert('You do not have permission to manage assessments or examinations.');
    window.location.href = (window.getAppPageUrl ? window.getAppPageUrl('dashboard.html') : 'dashboard.html');
    return;
  }

  const isScopedLecturer = Boolean(accessContext.isLecturer && !accessContext.isSuperAdmin);
  const isCourseScoped = isScopedLecturer || isScopedTA;
  const allowedSubjectIds = isScopedTA
    ? new Set(taResCourses.map(c => String(c.subject_id)))
    : new Set((accessContext.assignedSubjectIds || []).map(String));
  const allowedSubjectNames = isScopedTA
    ? new Set(taResCourses.map(c => String(c.subject_name || '').trim().toLowerCase()))
    : new Set((accessContext.assignedSubjectNames || []).map(n => String(n).trim().toLowerCase()));
  const taEditableIds = new Set(taEditCourses.map(c => String(c.subject_id)));
  const taEditableNames = new Set(taEditCourses.map(c => String(c.subject_name || '').trim().toLowerCase()));
  const taLecturerBySubjectId = new Map(taResCourses.map(c => [String(c.subject_id), c.lecturer_id || null]));
  const taNameToId = new Map(taResCourses.map(c => [String(c.subject_name || '').trim().toLowerCase(), String(c.subject_id)]));

  if (isScopedTA) {
    const lecNames = [...new Set(taResCourses.map(c => c.lecturer_name).filter(Boolean))];
    const subEl = document.querySelector('.admin-header-title p');
    if (subEl) {
      subEl.textContent = lecNames.length
        ? `TA Assessments & Mock Exams — Serving ${lecNames.join(', ')} (${taEditCourses.length ? 'assigned courses only' : 'read-only access'}).`
        : 'TA Assessments & Mock Exams — Assigned lecturer courses only.';
    }
    if (!taEditCourses.length) {
      const caFormCard = document.getElementById('courseAssessmentForm')?.closest('.admin-card');
      if (caFormCard) caFormCard.style.display = 'none';
      const createTabBtn = document.getElementById('tabBtnCreateExam');
      if (createTabBtn) createTabBtn.style.display = 'none';
    }
  }

  let allSubjects = [];
  let allAssessments = [];
  let activeMarksAssessment = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  const scheduleExamForm = document.getElementById('scheduleExamForm');
  const examSubjectSelect = document.getElementById('examSubject');
  const scheduledExamsTableBody = document.getElementById('scheduledExamsTableBody');

  // Tab switching
  document.querySelectorAll('.admin-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      tab.classList.add('active');
      const target = document.getElementById(tab.getAttribute('data-tab'));
      if (target) target.classList.add('active');
    });
  });

  // ─── Load Subjects ───────────────────────────────────────────────────────────
  const loadSubjects = async () => {
    try {
      const raw = await window.supaDB.getSubjects();
      let subjects = Array.isArray(raw) ? raw : (raw?.data || []);
      if (isCourseScoped) {
        subjects = subjects.filter(s => allowedSubjectIds.has(String(s.id)) || allowedSubjectNames.has(String(s.name || '').trim().toLowerCase()));
      }
      allSubjects = subjects;

      const formSubjects = isScopedTA
        ? subjects.filter(s => taEditableIds.has(String(s.id)) || taEditableNames.has(String(s.name || '').trim().toLowerCase()))
        : subjects;

      const caSelect = document.getElementById('caCourseSelect');
      const caFilter = document.getElementById('caFilterCourse');

      if (subjects && subjects.length > 0) {
        let html = '<option value="" disabled selected>Select a course / subject</option>';
        let caHtml = '<option value="">Select course...</option>';
        let filterHtml = '<option value="">All Courses</option>';
        formSubjects.forEach(sub => {
          html += `<option value="${esc(sub.name)}">${esc(sub.name)}</option>`;
          caHtml += `<option value="${esc(sub.id)}" data-name="${esc(sub.name)}">${esc(sub.name)}${sub.course_code ? ' (' + esc(sub.course_code) + ')' : ''}</option>`;
        });
        subjects.forEach(sub => {
          filterHtml += `<option value="${esc(sub.id)}">${esc(sub.name)}</option>`;
        });
        examSubjectSelect.innerHTML = formSubjects.length ? html : '<option value="" disabled selected>Read-only access (no editable courses)</option>';
        if (caSelect) caSelect.innerHTML = formSubjects.length ? caHtml : '<option value="" disabled selected>Read-only access</option>';
        if (caFilter) caFilter.innerHTML = filterHtml;
      } else {
        examSubjectSelect.innerHTML = '<option value="" disabled selected>No assigned courses found</option>';
        if (caSelect) caSelect.innerHTML = '<option value="" disabled selected>No assigned courses found</option>';
      }
    } catch (e) {
      console.error(e);
      examSubjectSelect.innerHTML = '<option value="" disabled selected>Error loading subjects</option>';
    }
  };

  // ─── Load Scheduled Exams Table ──────────────────────────────────────────────
  const loadScheduledExams = async () => {
    try {
      let exams = await window.supaDB.getScheduledExams();
      if (isCourseScoped && Array.isArray(exams)) {
        exams = exams.filter(ex =>
          (ex.subject_id && allowedSubjectIds.has(String(ex.subject_id))) ||
          (ex.subject && allowedSubjectNames.has(String(ex.subject).trim().toLowerCase()))
        );
      }
      window.cachedExams = exams; // Cache for edit
      if (exams && exams.length > 0) {
        const now = new Date();
        let html = '';

        exams.forEach(exam => {
          const startTime = new Date(exam.start_time);
          const endTime   = new Date(exam.end_time);
          const qCount    = Array.isArray(exam.questions_data) ? exam.questions_data.length : '?';

          let statusHtml;
          if (now < startTime) {
            statusHtml = '<span class="badge-type" style="background:var(--secondary);color:white;padding:4px 10px;border-radius:99px;font-size:var(--text-xs);">Upcoming</span>';
          } else if (now >= startTime && now <= endTime) {
            statusHtml = '<span class="badge-type" style="background:var(--success);color:white;padding:4px 10px;border-radius:99px;font-size:var(--text-xs);">Active Now</span>';
          } else {
            statusHtml = '<span class="badge-type" style="background:var(--surface-hover);color:var(--text-light);padding:4px 10px;border-radius:99px;font-size:var(--text-xs);">Completed</span>';
          }

          const canEditThisExam = !isScopedTA ||
            (exam.subject_id && taEditableIds.has(String(exam.subject_id))) ||
            (exam.subject && taEditableNames.has(String(exam.subject).trim().toLowerCase()));
          html += `
            <tr>
              <td><strong>${exam.title}</strong></td>
              <td>${exam.subject}</td>
              <td>${qCount} Qs</td>
              <td>${startTime.toLocaleString()}</td>
              <td>${endTime.toLocaleString()}</td>
              <td>${exam.duration_minutes || 60} mins</td>
              <td>${statusHtml}</td>
              <td>
                <div class="table-actions">
                  ${canEditThisExam ? `
                  <button class="btn-icon edit" aria-label="Edit" onclick="window.editExam('${exam.id}')">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                  </button>
                  <button class="btn-icon delete" aria-label="Delete" onclick="window.deleteExam('${exam.id}')">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
                  </button>` : '<span style="font-size:11px;color:var(--text-light);">Read-only</span>'}
                </div>
              </td>
            </tr>
          `;
        });
        scheduledExamsTableBody.innerHTML = html;
      } else {
        scheduledExamsTableBody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-light);">No scheduled exams yet. Click "Schedule New Exam" to create one.</td></tr>';
      }
    } catch (e) {
      console.error(e);
      scheduledExamsTableBody.innerHTML = '<tr><td colspan="7" style="color:var(--danger);">Failed to load exams.</td></tr>';
    }
  };

  // ─── Plain Text Parser ───────────────────────────────────────────────────────
  /**
   * Parses plain-text questions like:
   *   1. What is X?
   *   A. Option one
   *   B. Option two
   *   C. Option three
   *   D. Option four
   *
   * And an answer key like: "A, B, C, D, A, ..."
   *
   * Returns an array of { question, options, answer } objects,
   * or throws an Error with a descriptive message.
   */
  function parsePlainTextExam(questionsText, answerKeyText) {
    const letterToIndex = { A: 0, B: 1, C: 2, D: 3 };

    // ── Step 1: Parse the answer key ────────────────────────────────────────
    const rawKeys = answerKeyText.split(',').map(s => s.trim().toUpperCase());
    if (rawKeys.some(k => !['A','B','C','D'].includes(k))) {
      throw new Error(`Answer key contains invalid letters. Only A, B, C, D are allowed. Found: "${rawKeys.find(k => !['A','B','C','D'].includes(k))}"`);
    }
    const answerIndexes = rawKeys.map(k => letterToIndex[k]);

    // ── Step 2: Split text into question blocks ──────────────────────────────
    // Split on lines starting with a number followed by a dot/parenthesis
    const lines = questionsText.split('\n').map(l => l.trim()).filter(l => l.length > 0);

    // Identify where each question starts (lines that begin with "N." or "N)")
    const questionStartRegex = /^(\d+)[.)]\s+(.+)/;
    const optionRegex        = /^([A-D])[.)]\s+(.+)/i;

    const questionBlocks = [];
    let currentBlock = null;

    for (const line of lines) {
      const qMatch = line.match(questionStartRegex);
      const oMatch = line.match(optionRegex);

      if (qMatch) {
        if (currentBlock) questionBlocks.push(currentBlock);
        currentBlock = { question: qMatch[2].trim(), options: [] };
      } else if (oMatch && currentBlock) {
        currentBlock.options.push(oMatch[2].trim());
      } else if (currentBlock && currentBlock.options.length === 0) {
        // Continuation of the question text on the next line
        currentBlock.question += ' ' + line;
      }
    }
    if (currentBlock) questionBlocks.push(currentBlock);

    // ── Step 3: Validate ────────────────────────────────────────────────────
    if (questionBlocks.length === 0) {
      throw new Error('No questions found. Make sure each question starts with a number (1. 2. etc.) and options start with letters (A. B. C. D.)');
    }

    // Every question must have exactly 4 options
    questionBlocks.forEach((block, i) => {
      if (block.options.length !== 4) {
        throw new Error(`Question ${i + 1} has ${block.options.length} option(s). Each question must have exactly 4 options (A, B, C, D).`);
      }
    });

    if (answerIndexes.length !== questionBlocks.length) {
      throw new Error(`Mismatch: You have ${questionBlocks.length} question(s) but ${answerIndexes.length} answer(s) in the key. They must match.`);
    }

    // ── Step 4: Build final JSON ─────────────────────────────────────────────
    return questionBlocks.map((block, i) => ({
      question: block.question,
      options:  block.options,
      answer:   answerIndexes[i]
    }));
  }

  // ─── Form Submission ─────────────────────────────────────────────────────────
  if (scheduleExamForm) {
    scheduleExamForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      const title         = document.getElementById('examTitle').value.trim();
      const subject       = examSubjectSelect.value;
      const startTimeStr  = document.getElementById('examStartTime').value;
      const endTimeStr    = document.getElementById('examEndTime').value;
      const durationMins  = parseInt(document.getElementById('examDuration').value) || 60;
      const questionsText = document.getElementById('examQuestionsText').value.trim();
      const answerKeyText = document.getElementById('examAnswerKey').value.trim();

      const startIso = new Date(startTimeStr).toISOString();
      const endIso   = new Date(endTimeStr).toISOString();

      // Validate dates
      if (new Date(startTimeStr) >= new Date(endTimeStr)) {
        window.showToast('End time must be after start time.', 'error');
        return;
      }

      // Parse plain text into structured questions
      let parsedQuestions;
      try {
        parsedQuestions = parsePlainTextExam(questionsText, answerKeyText);
      } catch (err) {
        window.showToast('Error: ' + err.message, 'error');
        return;
      }

      const submitBtn = scheduleExamForm.querySelector('button[type="submit"]');
      const originalText = submitBtn.textContent;
      submitBtn.disabled = true;

      const matchedSubj = allSubjects.find(s => String(s.name).trim().toLowerCase() === String(subject).trim().toLowerCase());
      const payload = {
        title,
        subject,
        subject_id: matchedSubj ? matchedSubj.id : null,
        created_by: accessContext.user ? accessContext.user.id : null,
        start_time: startIso,
        end_time: endIso,
        duration_minutes: durationMins,
        questions_data: parsedQuestions
      };

      let result;
      const saveAsNewCheckbox = document.getElementById('saveAsNewCheckbox');
      if (scheduleExamForm.dataset.editId && (!saveAsNewCheckbox || !saveAsNewCheckbox.checked)) {
        submitBtn.innerHTML = '<span class="spinner spinner-sm"></span> Updating...';
        result = await window.supaDB.updateScheduledExam(scheduleExamForm.dataset.editId, payload);
      } else {
        submitBtn.innerHTML = '<span class="spinner spinner-sm"></span> Scheduling...';
        result = await window.supaDB.createScheduledExam(payload);
      }
      
      const { error } = result;

      submitBtn.disabled = false;
      submitBtn.textContent = originalText;

      if (error) {
        console.error(error);
        window.showToast('Failed to save exam. See console for details.', 'error');
      } else {
        window.showToast(`Exam saved! (${parsedQuestions.length} questions parsed)`, 'success');
        scheduleExamForm.reset();
        delete scheduleExamForm.dataset.editId;
        document.querySelector('[data-tab="create-exam"]').textContent = 'Schedule New Exam';
        document.querySelector('[data-tab="manage-exams"]').click();
        loadScheduledExams();
      }
    });
    
    // Clear form listener for resetting edit mode
    scheduleExamForm.addEventListener('reset', () => {
      delete scheduleExamForm.dataset.editId;
      const tabBtn = document.querySelector('[data-tab="create-exam"]');
      if (tabBtn) tabBtn.textContent = 'Schedule New Exam';
      
      const saveAsNewContainer = document.getElementById('saveAsNewContainer');
      const saveAsNewCheckbox = document.getElementById('saveAsNewCheckbox');
      if (saveAsNewContainer) saveAsNewContainer.style.display = 'none';
      if (saveAsNewCheckbox) saveAsNewCheckbox.checked = false;
    });
  }

  // ─── Global delete ───────────────────────────────────────────────────────────
  window.deleteExam = async (id) => {
    if (confirm('Are you sure you want to delete this scheduled exam? This cannot be undone.')) {
      const { error } = await window.supaDB.deleteScheduledExam(id);
      if (error) {
        window.showToast('Failed to delete exam.', 'error');
      } else {
        window.showToast('Exam deleted.', 'success');
        loadScheduledExams();
      }
    }
  };

  // ─── Global edit ─────────────────────────────────────────────────────────────
  window.editExam = (id) => {
    const exam = window.cachedExams?.find(e => e.id === id);
    if (!exam) return;

    const formatDateTime = (isoString) => {
      const d = new Date(isoString);
      return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    };

    document.getElementById('examTitle').value = exam.title;
    document.getElementById('examSubject').value = exam.subject;
    document.getElementById('examStartTime').value = formatDateTime(exam.start_time);
    document.getElementById('examEndTime').value = formatDateTime(exam.end_time);
    document.getElementById('examDuration').value = exam.duration_minutes || 60;

    const qData = exam.questions_data || [];
    const indexToLetter = {0:'A', 1:'B', 2:'C', 3:'D'};
    let qText = '';
    let keys = [];
    
    qData.forEach((q, i) => {
      qText += `${i+1}. ${q.question}\n`;
      if (q.options && q.options.length >= 4) {
        qText += `A. ${q.options[0]}\n`;
        qText += `B. ${q.options[1]}\n`;
        qText += `C. ${q.options[2]}\n`;
        qText += `D. ${q.options[3]}\n\n`;
      }
      keys.push(indexToLetter[q.answer]);
    });

    document.getElementById('examQuestionsText').value = qText.trim();
    document.getElementById('examAnswerKey').value = keys.join(', ');

    scheduleExamForm.dataset.editId = id;
    
    const saveAsNewContainer = document.getElementById('saveAsNewContainer');
    if (saveAsNewContainer) saveAsNewContainer.style.display = 'block';
    
    const createTabBtn = document.querySelector('[data-tab="create-exam"]');
    if (createTabBtn) {
      createTabBtn.textContent = 'Edit Exam';
      createTabBtn.click();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // ─── Course Assessments & Marks Entry ────────────────────────────────────────
  const caDateInput = document.getElementById('caDate');
  if (caDateInput && !caDateInput.value) caDateInput.value = new Date().toISOString().split('T')[0];

  const caTypeLabels = {
    class_test: 'Class Test',
    quiz: 'Quiz',
    assignment: 'Assignment',
    practical: 'Practical',
    mid_semester: 'Mid-Semester',
    exam: 'Examination'
  };

  async function loadCourseAssessments() {
    const tbody = document.getElementById('courseAssessmentsTableBody');
    if (!tbody) return;
    try {
      const { data, error } = await window.supaDB.getCourseAssessments();
      if (error) throw error;
      let list = data || [];
      if (isScopedLecturer) {
        list = list.filter(a => allowedSubjectIds.has(String(a.subject_id)) || allowedSubjectNames.has(String(a.subject_name || '').trim().toLowerCase()));
      } else if (isScopedTA) {
        const client = typeof window.getSupabaseClient === 'function' ? window.getSupabaseClient() : window.supabaseClient;
        const taUid = String(accessContext.effectiveUserId || accessContext.user.id);
        let accessibleAssessIds = null;
        if (client) {
          try {
            const { data: rpcAssessIds, error: rpcErr } = await client.rpc('ta_accessible_assessment_ids', { p_ta_user_id: taUid });
            if (!rpcErr && Array.isArray(rpcAssessIds)) {
              accessibleAssessIds = new Set(rpcAssessIds.map(String));
            }
          } catch (_) { }
        }
        list = list.filter(a => {
          const sid = a.subject_id ? String(a.subject_id) : taNameToId.get(String(a.subject_name || '').trim().toLowerCase());
          if (!sid || !allowedSubjectIds.has(sid)) return false;
          if (accessibleAssessIds) return accessibleAssessIds.has(String(a.id));
          return true;
        });
      }
      allAssessments = list;
      renderCourseAssessmentsTable();
    } catch (err) {
      console.error('loadCourseAssessments error:', err);
      tbody.innerHTML = `<tr><td colspan="7" style="color:var(--danger);">Failed to load assessments: ${esc(err.message || err)}</td></tr>`;
    }
  }

  function renderCourseAssessmentsTable() {
    const tbody = document.getElementById('courseAssessmentsTableBody');
    if (!tbody) return;
    const courseFilter = document.getElementById('caFilterCourse')?.value || '';
    const typeFilter = document.getElementById('caFilterType')?.value || '';

    const filtered = allAssessments.filter(a => {
      if (courseFilter && String(a.subject_id) !== String(courseFilter)) return false;
      if (typeFilter && a.assessment_type !== typeFilter) return false;
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-light);padding:24px;">No course assessments created yet. Use the form above to add one.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(a => {
      const statusBadge = a.is_finalized
        ? '<span class="badge badge-warning" style="background:#fef3c7;color:#92400e;">Finalized &amp; Locked</span>'
        : (a.is_published
          ? '<span class="badge badge-success">Published</span>'
          : '<span class="badge badge-secondary">Draft</span>');

      const canEditSubject = !isScopedTA || taEditableIds.has(String(a.subject_id)) || taEditableNames.has(String(a.subject_name || '').trim().toLowerCase());
      const canModify = accessContext.isSuperAdmin || (!a.is_finalized && canEditSubject);
      return `
        <tr>
          <td><strong>${esc(a.title)}</strong>${a.instructions ? `<div style="font-size:11px;color:var(--text-light);">${esc(a.instructions)}</div>` : ''}</td>
          <td>${esc(a.subject_name)}</td>
          <td><span class="badge badge-primary">${esc(caTypeLabels[a.assessment_type] || a.assessment_type)}</span></td>
          <td><strong>${a.max_marks}</strong></td>
          <td><div>${esc(a.assessment_date || '')}</div><div style="font-size:11px;color:var(--text-light);">${esc(a.academic_year)} &bull; ${esc(a.semester)}</div></td>
          <td>${statusBadge}</td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary ca-enter-marks-btn" data-id="${esc(a.id)}">${canModify ? 'Enter Marks' : 'View Marks'}</button>
              ${canModify ? `<button type="button" class="btn btn-sm btn-outline ca-edit-btn" data-id="${esc(a.id)}">Edit</button>` : ''}
              ${canModify ? `<button type="button" class="btn btn-sm btn-outline ca-toggle-pub-btn" data-id="${esc(a.id)}" data-pub="${a.is_published ? '1' : '0'}">${a.is_published ? 'Unpublish' : 'Publish'}</button>` : ''}
              ${(!a.is_finalized && !isScopedTA) ? `<button type="button" class="btn btn-sm btn-outline ca-finalize-btn" data-id="${esc(a.id)}" style="border-color:#d97706;color:#b45309;">Lock</button>` : ''}
              ${canModify ? `<button type="button" class="btn btn-sm btn-outline ca-delete-btn" data-id="${esc(a.id)}" style="border-color:var(--danger);color:var(--danger);">Delete</button>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.ca-enter-marks-btn').forEach(btn => {
      btn.onclick = () => openMarksModal(btn.dataset.id);
    });
    tbody.querySelectorAll('.ca-edit-btn').forEach(btn => {
      btn.onclick = () => startEditAssessment(btn.dataset.id);
    });
    tbody.querySelectorAll('.ca-toggle-pub-btn').forEach(btn => {
      btn.onclick = async () => {
        const nextPub = btn.dataset.pub !== '1';
        const { error } = await window.supaDB.updateCourseAssessment(btn.dataset.id, { is_published: nextPub });
        if (error) return window.showToast('Update failed: ' + error.message, 'error');
        window.showToast(nextPub ? 'Results published to students.' : 'Assessment set to draft.', 'success');
        loadCourseAssessments();
      };
    });
    tbody.querySelectorAll('.ca-finalize-btn').forEach(btn => {
      btn.onclick = () => finalizeAssessmentAction(btn.dataset.id);
    });
    tbody.querySelectorAll('.ca-delete-btn').forEach(btn => {
      btn.onclick = async () => {
        if (!confirm('Delete this assessment and its scores? This cannot be undone.')) return;
        const { error } = await window.supaDB.deleteCourseAssessment(btn.dataset.id);
        if (error) return window.showToast('Delete failed: ' + error.message, 'error');
        window.showToast('Assessment deleted.', 'success');
        loadCourseAssessments();
      };
    });
  }

  document.getElementById('caFilterCourse')?.addEventListener('change', renderCourseAssessmentsTable);
  document.getElementById('caFilterType')?.addEventListener('change', renderCourseAssessmentsTable);

  function resetAssessmentForm() {
    document.getElementById('caEditId').value = '';
    document.getElementById('courseAssessmentForm').reset();
    document.getElementById('caDate').value = new Date().toISOString().split('T')[0];
    document.getElementById('caYear').value = '2025/2026';
    document.getElementById('caMaxMarks').value = '20';
    document.getElementById('caPublishCb').checked = true;
    document.getElementById('assessmentFormHeading').textContent = 'Create Course Assessment';
    document.getElementById('caSaveBtn').textContent = 'Create Assessment';
    document.getElementById('resetAssessmentFormBtn').style.display = 'none';
  }
  document.getElementById('resetAssessmentFormBtn')?.addEventListener('click', resetAssessmentForm);

  function startEditAssessment(id) {
    const a = allAssessments.find(item => item.id === id);
    if (!a) return;
    document.getElementById('caEditId').value = a.id;
    document.getElementById('caTitle').value = a.title;
    document.getElementById('caCourseSelect').value = a.subject_id;
    document.getElementById('caType').value = a.assessment_type;
    document.getElementById('caMaxMarks').value = a.max_marks;
    document.getElementById('caDate').value = a.assessment_date || '';
    document.getElementById('caYear').value = a.academic_year || '2025/2026';
    document.getElementById('caSemester').value = a.semester || 'Semester 1';
    document.getElementById('caPublishCb').checked = Boolean(a.is_published);
    document.getElementById('caInstructions').value = a.instructions || '';
    document.getElementById('assessmentFormHeading').textContent = 'Edit Course Assessment';
    document.getElementById('caSaveBtn').textContent = 'Save Assessment Changes';
    document.getElementById('resetAssessmentFormBtn').style.display = 'inline-block';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.getElementById('courseAssessmentForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('caEditId').value;
    const courseSel = document.getElementById('caCourseSelect');
    const subjectId = courseSel.value;
    const subjectObj = allSubjects.find(s => String(s.id) === String(subjectId));
    const maxMarks = parseFloat(document.getElementById('caMaxMarks').value);
    if (!subjectId || !subjectObj) return window.showToast('Please select a course.', 'error');
    if (isNaN(maxMarks) || maxMarks <= 0) return window.showToast('Maximum marks must be greater than 0.', 'error');

    const payload = {
      subject_id: subjectId,
      subject_name: subjectObj.name,
      lecturer_id: isScopedTA
        ? (taLecturerBySubjectId.get(String(subjectId)) || null)
        : (accessContext.isLecturer && accessContext.isAdminPreview ? accessContext.effectiveUserId : undefined),
      title: document.getElementById('caTitle').value.trim(),
      assessment_type: document.getElementById('caType').value,
      max_marks: maxMarks,
      assessment_date: document.getElementById('caDate').value,
      academic_year: document.getElementById('caYear').value.trim() || '2025/2026',
      semester: document.getElementById('caSemester').value,
      instructions: document.getElementById('caInstructions').value.trim() || null,
      is_published: document.getElementById('caPublishCb').checked
    };

    const res = editId
      ? await window.supaDB.updateCourseAssessment(editId, payload)
      : await window.supaDB.createCourseAssessment(payload);

    if (res.error) return window.showToast('Save failed: ' + res.error.message, 'error');
    window.showToast(editId ? 'Assessment updated.' : 'Course assessment created!', 'success');
    resetAssessmentForm();
    loadCourseAssessments();
  });

  async function finalizeAssessmentAction(assessmentId) {
    if (!confirm('Finalize and lock this assessment?\n\nOnce locked, scores become read-only to lecturers and results are published to students.')) return;
    const { error } = await window.supaDB.finalizeCourseAssessment(assessmentId);
    if (error) return window.showToast('Failed to finalize: ' + error.message, 'error');
    window.showToast('Assessment finalized and locked.', 'success');
    document.getElementById('marksEntryModal')?.classList.remove('active');
    loadCourseAssessments();
  }

  // ─── Class-Wide & Individual Marks Entry Modal ─────────────────────────────
  const marksModal = document.getElementById('marksEntryModal');
  document.getElementById('closeMarksModal')?.addEventListener('click', () => marksModal?.classList.remove('active'));

  async function openMarksModal(assessmentId) {
    const assessment = allAssessments.find(a => a.id === assessmentId);
    if (!assessment || !marksModal) return;
    activeMarksAssessment = assessment;

    const canEditThisMarks = !isScopedTA || taEditableIds.has(String(assessment.subject_id)) || taEditableNames.has(String(assessment.subject_name || '').trim().toLowerCase());
    const lockedForUser = Boolean((assessment.is_finalized && !accessContext.isSuperAdmin) || !canEditThisMarks);
    document.getElementById('marksModalTitle').textContent = `Marks Entry — ${assessment.title}`;
    document.getElementById('marksModalSubtitle').textContent = `${assessment.subject_name} | ${caTypeLabels[assessment.assessment_type] || assessment.assessment_type} | Max Marks: ${assessment.max_marks}`;
    document.getElementById('marksModalMaxLabel').textContent = assessment.max_marks;
    document.getElementById('marksLockedBanner').style.display = lockedForUser ? 'block' : 'none';
    document.getElementById('saveAllMarksBtn').style.display = lockedForUser ? 'none' : 'inline-flex';
    document.getElementById('finalizeAssessmentFromModalBtn').style.display = (assessment.is_finalized || isScopedTA) ? 'none' : 'inline-flex';

    const tbody = document.getElementById('marksEntryTableBody');
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-light);">Loading enrolled students...</td></tr>';
    marksModal.classList.add('active');

    try {
      const [enrollRes, studentsRes, scoresRes] = await Promise.all([
        window.supaDB.getStudentCourseEnrollments({ subjectId: assessment.subject_id }),
        window.supaDB.getAllStudents(),
        window.supaDB.getAssessmentScores(assessment.id)
      ]);

      const enrolledIds = new Set((enrollRes.data || []).map(e => String(e.user_id)));
      const selfUid = accessContext ? String(accessContext.effectiveUserId || accessContext.user?.id || '') : null;
      const enrolledStudents = (studentsRes.data || []).filter(st =>
        (!isScopedTA || !selfUid || String(st.id) !== selfUid) &&
        (enrolledIds.has(String(st.id)) ||
        (st.course && st.course.trim().toLowerCase() === assessment.subject_name.trim().toLowerCase()))
      ).sort((a, b) => (a.full_name || a.email || '').localeCompare(b.full_name || b.email || ''));

      const scoreMap = {};
      (scoresRes.data || []).forEach(s => { scoreMap[String(s.student_id)] = s; });

      if (!enrolledStudents.length) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-light);padding:20px;">No students enrolled in this course yet.</td></tr>';
        return;
      }

      tbody.innerHTML = enrolledStudents.map((st, idx) => {
        const existing = scoreMap[String(st.id)];
        const val = existing ? existing.marks_obtained : '';
        const pct = existing && existing.percentage != null ? existing.percentage : (val !== '' ? Math.round((Number(val) / assessment.max_marks) * 1000) / 10 : null);
        const grade = pct !== null && window.PrepTrackGrade ? window.PrepTrackGrade.getGrade(pct) : '—';
        const badgeCls = pct !== null && window.PrepTrackGrade ? window.PrepTrackGrade.getGradeBadgeClass(pct) : 'badge-secondary';
        const comment = existing ? (existing.lecturer_comment || '') : '';

        return `
          <tr data-student-id="${esc(st.id)}" data-student-name="${esc(st.full_name || 'Student')}" data-index-number="${esc(st.index_number || 'N/A')}" data-search="${esc((st.full_name || '') + ' ' + (st.index_number || '') + ' ' + (st.email || '')).toLowerCase()}">
            <td>${idx + 1}</td>
            <td><strong>${esc(st.full_name || 'Student')}</strong><div style="font-size:11px;color:var(--text-light);">${esc(st.email || '')}</div></td>
            <td>${esc(st.index_number || 'N/A')}</td>
            <td>
              <input type="number" class="admin-input marks-input" min="0" max="${assessment.max_marks}" step="0.5" value="${val}" placeholder="0 - ${assessment.max_marks}" ${lockedForUser ? 'disabled' : ''} style="width:110px;">
            </td>
            <td class="marks-grade-cell">
              ${pct !== null ? `<strong>${pct}%</strong> <span class="badge ${badgeCls}">${grade}</span>` : '<span style="color:var(--text-light);">—</span>'}
            </td>
            <td>
              <input type="text" class="admin-input marks-comment-input" placeholder="Feedback..." value="${esc(comment)}" ${lockedForUser ? 'disabled' : ''}>
            </td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('.marks-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const row = inp.closest('tr');
          const cell = row.querySelector('.marks-grade-cell');
          const rawVal = inp.value.trim();
          if (rawVal === '') {
            cell.innerHTML = '<span style="color:var(--text-light);">—</span>';
            inp.style.borderColor = '';
            return;
          }
          const num = parseFloat(rawVal);
          if (isNaN(num) || num < 0 || num > Number(assessment.max_marks)) {
            inp.style.borderColor = 'var(--danger, #ef4444)';
            cell.innerHTML = `<span style="color:var(--danger);font-size:12px;font-weight:700;">Exceeds max (${assessment.max_marks})</span>`;
            return;
          }
          inp.style.borderColor = '';
          const pct = Math.round((num / Number(assessment.max_marks)) * 1000) / 10;
          const grade = window.PrepTrackGrade ? window.PrepTrackGrade.getGrade(pct) : '—';
          const badgeCls = window.PrepTrackGrade ? window.PrepTrackGrade.getGradeBadgeClass(pct) : 'badge-secondary';
          cell.innerHTML = `<strong>${pct}%</strong> <span class="badge ${badgeCls}">${grade}</span>`;
        });
      });
    } catch (err) {
      console.error('openMarksModal error:', err);
      tbody.innerHTML = `<tr><td colspan="6" style="color:var(--danger);">Error loading students: ${esc(err.message)}</td></tr>`;
    }
  }

  document.getElementById('marksStudentSearch')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#marksEntryTableBody tr[data-student-id]').forEach(tr => {
      tr.style.display = (!q || (tr.dataset.search || '').includes(q)) ? '' : 'none';
    });
  });

  document.getElementById('saveAllMarksBtn')?.addEventListener('click', async () => {
    if (!activeMarksAssessment) return;
    const rows = Array.from(document.querySelectorAll('#marksEntryTableBody tr[data-student-id]'));
    const payload = [];
    for (const row of rows) {
      const valStr = row.querySelector('.marks-input').value.trim();
      if (valStr === '') continue;
      const num = parseFloat(valStr);
      if (isNaN(num) || num < 0 || num > Number(activeMarksAssessment.max_marks)) {
        window.showToast(`Invalid score (${valStr}). Marks must be between 0 and ${activeMarksAssessment.max_marks}.`, 'error');
        row.querySelector('.marks-input').focus();
        return;
      }
      payload.push({
        assessment_id: activeMarksAssessment.id,
        student_id: row.dataset.studentId,
        marks_obtained: num,
        lecturer_comment: row.querySelector('.marks-comment-input').value.trim()
      });
    }
    if (!payload.length) return window.showToast('Enter at least one student mark to save.', 'warning');
    const btn = document.getElementById('saveAllMarksBtn');
    btn.disabled = true; btn.textContent = 'Saving...';
    const { error } = await window.supaDB.upsertAssessmentScores(payload);
    btn.disabled = false; btn.textContent = 'Save All Marks';
    if (error) return window.showToast('Failed to save marks: ' + error.message, 'error');
    window.showToast(`Saved marks for ${payload.length} student(s).`, 'success');
    loadCourseAssessments();
  });

  document.getElementById('finalizeAssessmentFromModalBtn')?.addEventListener('click', () => {
    if (activeMarksAssessment) finalizeAssessmentAction(activeMarksAssessment.id);
  });

  document.getElementById('printMarksModalBtn')?.addEventListener('click', () => {
    if (!activeMarksAssessment) return;
    const trList = Array.from(document.querySelectorAll('#marksEntryTableBody tr[data-student-id]'))
      .filter(tr => tr.style.display !== 'none');
    if (!trList.length) {
      window.showToast?.('No student results to print.', 'warning');
      return;
    }
    const max = Number(activeMarksAssessment.max_marks || 100);
    const rows = trList.map(tr => {
      const indexNo = tr.dataset.indexNumber || 'N/A';
      const name = tr.dataset.studentName || 'Student';
      const rawVal = tr.querySelector('.marks-input')?.value.trim() || '';
      if (rawVal === '') return [name, indexNo, 'Not graded', '—'];
      const num = parseFloat(rawVal);
      if (isNaN(num)) return [name, indexNo, rawVal, '—'];
      const pct = max ? Math.round((num / max) * 1000) / 10 : 0;
      const grade = window.PrepTrackGrade ? window.PrepTrackGrade.getGrade(pct) : '—';
      return [name, indexNo, `${num}/${max} (${pct}%)`, grade];
    });
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const title = `${activeMarksAssessment.subject_name || 'Course'} — ${activeMarksAssessment.title || 'Assessment Results'}`;
    window.printReportTable({
      title,
      subtitle: `Generated ${date}. Max Marks: ${max}. Students listed: ${rows.length}.`,
      headings: ['Student Name', 'Index Number', 'Result', 'Grade'],
      colWidths: [0.36, 0.24, 0.26, 0.14],
      rows
    });
  });

  // ─── Init ────────────────────────────────────────────────────────────────────
  loadSubjects();
  loadScheduledExams();
  loadCourseAssessments();
});
