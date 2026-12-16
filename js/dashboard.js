// ============================================
// PrepTrack - Dashboard Logic
// Handles dashboard data, charts, course personalization, and interactions
// ============================================

document.addEventListener('DOMContentLoaded', () => {
  // Only execute on dashboard page
  if (!document.querySelector('.dashboard-layout')) return;

  // Initialize Dashboard
  initDashboard();

  async function initDashboard() {
    // Lecturer role renders the course-scoped Lecturer Dashboard instead of student mock stats
    if (typeof window.initLecturerDashboard === 'function') {
      try {
        const handled = await window.initLecturerDashboard();
        if (handled) return;
      } catch (lecErr) {
        console.warn('Lecturer dashboard check failed:', lecErr);
      }
    }

    // Fetch subjects dynamically, then load dashboard data
    setTimeout(async () => {
      let subjects = ['Pedagogy', 'General Knowledge', 'Curriculum Studies', 'Assessment', 'ICT in Education', 'Educational Psychology'];
      let userSelectedSubjectNames = null;
      let hasCustomPreferences = false;

      const client = window.getSupabaseClient ? window.getSupabaseClient() : window.supabaseClient;

      if (window.supaDB && window.supaDB.getSubjects) {
        const fetched = await window.supaDB.getSubjects();
        if (fetched && fetched.length > 0) {
          subjects = fetched.map(s => s.name);
        }
      }

      // Check student course preferences (Phase 4 Personalization)
      if (client && window.supaAuth && window.supaAuth.getCurrentUser) {
        try {
          const user = await window.supaAuth.getCurrentUser();
          if (user) {
            const preview = typeof window.getAdminPreview === 'function' ? window.getAdminPreview() : null;
            const targetStuId = (preview && preview.role === 'student' && preview.targetId) ? preview.targetId : user.id;
            const { data: prefs, error: prefErr } = await client
              .from('student_course_preferences')
              .select('subject_id')
              .eq('user_id', targetStuId);

            if (!prefErr && prefs && prefs.length > 0) {
              hasCustomPreferences = true;
              const subIds = prefs.map(p => p.subject_id);
              const { data: selectedSubs } = await client
                .from('subjects')
                .select('name')
                .in('id', subIds);

              if (selectedSubs && selectedSubs.length > 0) {
                userSelectedSubjectNames = selectedSubs.map(s => s.name);
                subjects = userSelectedSubjectNames; // Filter dashboard to student's chosen courses
              }
            }
          }
        } catch (prefCatch) {
          console.warn('Personalized course preferences check:', prefCatch);
        }
      }

      loadDashboardData(subjects, hasCustomPreferences);
    }, 600);
  }

  async function loadDashboardData(subjects, hasCustomPreferences) {
    // Get exam history to populate stats
    let history = [];
    if (window.supaDB && window.supaDB.getExamHistory && window.supaAuth && window.supaAuth.getCurrentUser) {
      const user = await window.supaAuth.getCurrentUser();
      if (user) {
        const preview = typeof window.getAdminPreview === 'function' ? window.getAdminPreview() : null;
        const isPreviewStudent = Boolean(preview && preview.role === 'student' && preview.targetId);
        const targetStuId = isPreviewStudent ? preview.targetId : user.id;
        // Check if user is blocked (skip signOut when an admin is previewing another student)
        if (!isPreviewStudent) {
          const profile = window.supaDB.getProfile ? await window.supaDB.getProfile(user.id) : null;
          if (profile && profile.blocked_until && new Date(profile.blocked_until) > new Date()) {
            const until = new Date(profile.blocked_until).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
            if (window.supaAuth.signOut) await window.supaAuth.signOut();
            localStorage.setItem('preptrack_blocked_until', until);
            localStorage.setItem('ntc_blocked_until', until); localStorage.setItem('preptrack_blocked_until', until);
            window.location.href = 'login.html';
            return;
          }
        }
        history = await window.supaDB.getExamHistory(targetStuId);
      }
    }

    // Fallback to local storage if empty (for guests/offline)
    if (!history || history.length === 0) {
      const cached = localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results');
      if (cached) {
        history = JSON.parse(cached);
      }
    }
    
    // Filter to only show real (scheduled) exam results
    history = (history || []).filter(exam => exam.scheduledExamId || exam.isScheduled);

    // If student selected specific courses, filter history to those subjects
    if (hasCustomPreferences && subjects && subjects.length > 0) {
      history = history.filter(exam => subjects.includes(exam.subject));
    }

    // Provide placeholder data if still empty, so the dashboard doesn't look broken
    if (history.length === 0) {
      const defaultSub1 = subjects[0] || 'Pedagogy';
      const defaultSub2 = subjects[1] || 'General Knowledge';
      const defaultSub3 = subjects[2] || 'Curriculum Studies';
      history = [
        { subject: defaultSub1, score: 45, total: 60, percentage: 75, date: new Date(Date.now() - 86400000 * 2).toISOString(), isScheduled: true },
        { subject: defaultSub2, score: 50, total: 60, percentage: 83, date: new Date(Date.now() - 86400000 * 5).toISOString(), isScheduled: true },
        { subject: defaultSub3, score: 38, total: 60, percentage: 63, date: new Date(Date.now() - 86400000 * 10).toISOString(), isScheduled: true }
      ];
    }

    updateStats(history);
    updateRecentScores(history);
    updateSubjectOverview(history, subjects, hasCustomPreferences);
    initCharts(history);

    // Animate in widgets
    document.querySelectorAll('.widget').forEach((el, index) => {
      el.style.opacity = '0';
      el.style.animation = `fadeInUp 0.35s ease ${index * 0.06}s forwards`;
    });
  }

  function updateStats(history) {
    const examsTakenEl = document.getElementById('statExamsTaken');
    const avgScoreEl = document.getElementById('statAvgScore');
    const bestSubjectEl = document.getElementById('statBestSubject');

    if (!examsTakenEl || !avgScoreEl || !bestSubjectEl) return;

    if (history.length === 0) {
      examsTakenEl.textContent = '0';
      avgScoreEl.textContent = '0%';
      bestSubjectEl.textContent = 'N/A';
      return;
    }

    examsTakenEl.textContent = history.length;

    const totalPercentage = history.reduce((acc, curr) => acc + curr.percentage, 0);
    const avgScore = Math.round(totalPercentage / history.length);
    avgScoreEl.textContent = `${avgScore}%`;

    const bestExam = history.reduce((prev, current) => (prev.percentage > current.percentage) ? prev : current);
    bestSubjectEl.textContent = bestExam.subject;
  }

  function updateRecentScores(history) {
    const container = document.getElementById('recentScoresContainer');
    if (!container) return;

    if (history.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="padding: 20px;">
          <p style="font-size: 13px; color: var(--text-light);">No exams taken yet.</p>
        </div>
      `;
      return;
    }

    const recent = [...history].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 4);

    let html = '<div class="recent-scores-list">';
    recent.forEach(exam => {
      const date = new Date(exam.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      const statusClass = exam.percentage >= 50 ? 'pass' : 'fail';

      html += `
        <div class="recent-score-item">
          <div class="recent-score-subject">
            <h5>${exam.subject}</h5>
            <p>${date}</p>
          </div>
          <div class="recent-score-value ${statusClass}">
            ${exam.percentage}%
          </div>
        </div>
      `;
    });
    html += '</div>';

    container.innerHTML = html;
  }

  function updateSubjectOverview(history, subjects, hasCustomPreferences) {
    const container = document.getElementById('subjectOverviewContainer');
    if (!container) return;

    if (!subjects || subjects.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="padding:var(--space-md); text-align:center;">
          <p style="color:var(--text-light); margin-bottom:12px; font-size:14px;">You haven't selected any courses yet.</p>
          <a href="courses.html" class="btn btn-sm btn-primary">Choose My Courses</a>
        </div>
      `;
      return;
    }

    const subjectScores = {};
    subjects.forEach(sub => {
      const exams = history.filter(h => h.subject === sub);
      subjectScores[sub] = exams.length > 0 ? Math.max(...exams.map(e => e.percentage)) : 0;
    });

    let html = '';
    if (!hasCustomPreferences) {
      html += `
        <div class="personalize-note">
          <span>Showing all courses. Select only your enrolled subjects for a focused view.</span>
          <a href="courses.html">Select courses &rarr;</a>
        </div>
      `;
    }

    html += '<div class="subject-overview-grid">';

    Object.entries(subjectScores).forEach(([subject, score]) => {
      let fillColor = 'var(--border-light)';
      if (score >= 70) fillColor = '#00BDFD';
      else if (score >= 50) fillColor = 'var(--primary)';
      else if (score > 0) fillColor = 'var(--warning)';

      html += `
        <div class="subject-overview-card">
          <div class="subject-overview-header">
            <div class="subject-overview-name" title="${subject}">
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${subject}</span>
            </div>
            <div class="subject-overview-score">${score}%</div>
          </div>
          <div class="subject-overview-bar">
            <div class="subject-overview-fill" style="background: ${fillColor}; width: ${score}%"></div>
          </div>
        </div>
      `;
    });

    html += '</div>';
    container.innerHTML = html;

    setTimeout(() => {
      const fills = container.querySelectorAll('.subject-overview-fill');
      fills.forEach(fill => {
        const width = fill.style.width;
        fill.style.width = '0';
        setTimeout(() => {
          fill.style.width = width;
        }, 100);
      });
    }, 100);
  }

  function initCharts(history) {
    const chartContainer = document.getElementById('performanceChart');
    if (!chartContainer) return;

    if (history.length === 0) {
      chartContainer.innerHTML = `
        <div class="chart-placeholder">
          Take some exams to see your performance graph
        </div>
      `;
      return;
    }

    const sortedHistory = [...history].sort((a, b) => new Date(a.date) - new Date(b.date)).slice(-6);

    let html = '<div class="bar-chart">';

    sortedHistory.forEach(exam => {
      const date = new Date(exam.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      const shortName = exam.subject.split(' ').map(w => w[0]).join('').toUpperCase();

      html += `
        <div class="bar-chart-item" title="${exam.subject} · ${exam.percentage}% (${date})">
          <div class="bar-chart-value">${exam.percentage}%</div>
          <div class="bar-chart-bar" style="height: 0%" data-height="${exam.percentage}%"></div>
          <div class="bar-chart-label">${shortName}<br><span style="font-size: 9px; opacity:0.75;">${date}</span></div>
        </div>
      `;
    });

    html += '</div>';
    chartContainer.innerHTML = html;

    setTimeout(() => {
      const bars = chartContainer.querySelectorAll('.bar-chart-bar');
      bars.forEach(bar => {
        bar.style.height = bar.getAttribute('data-height');
      });
    }, 150);

    const overallProgress = document.getElementById('overallProgressRing');
    const overallValue = document.getElementById('overallProgressValue');

    if (overallProgress && overallValue) {
      const totalPercentage = history.reduce((acc, curr) => acc + curr.percentage, 0);
      const avgScore = Math.round(totalPercentage / history.length);

      overallValue.textContent = `${avgScore}%`;

      const circumference = 339.29;
      const offset = circumference - (avgScore / 100) * circumference;

      overallProgress.style.strokeDashoffset = offset;

      if (avgScore >= 70) overallProgress.style.stroke = '#00BDFD';
      else if (avgScore >= 50) overallProgress.style.stroke = 'var(--primary)';
      else overallProgress.style.stroke = 'var(--warning)';
    }
  }
});
