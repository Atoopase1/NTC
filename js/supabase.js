<<<<<<< HEAD
// ============================================
// PREPTRACK - Supabase Integration
// Connects to Supabase backend for Auth & DB
// ============================================

// Configuration provided in prompt
const SUPABASE_URL = 'https://wyaadzxbuvaehxvxikgw.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind5YWFkenhidXZhZWh4dnhpa2d3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA5NjYxMDUsImV4cCI6MjA5NjU0MjEwNX0.fktLQXecCzaFxp9Dco0XppEoMjpPdTlypYzVA1RGlQI';

// Initialize Supabase Client
// Note: Requires supabase-js library to be loaded in HTML via CDN:
// <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
let supabaseClient = null;

function initSupabase() {
  if (typeof supabase !== 'undefined') {
    supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  } else {
    console.error('Supabase library not loaded. Please include the CDN script in HTML.');
  }
}

// Initialize on load
initSupabase();
// Expose live reference functions globally
window.getSupabaseClient = function() { return supabaseClient; };
// Also set window.supabaseClient for legacy references
Object.defineProperty(window, 'supabaseClient', {
  get: function() { return supabaseClient; },
  configurable: true
});

// --- Auth Functions --- //

/**
 * Register a new user
 */
async function signUp(email, password, fullName, phone) {
  if (!supabaseClient) return { error: { message: 'Supabase not initialized' } };
  
  try {
    const { data, error } = await supabaseClient.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          phone: phone
        }
      }
    });
    
    if (error) throw error;
    
    // Create profile record if signup was successful
    if (data.user) {
      await createProfile(data.user.id, fullName, phone, email);
    }
    
    return { data, error: null };
  } catch (error) {
    console.error('Signup error:', error);
    return { data: null, error };
  }
}

/**
 * Login existing user
 */
async function signIn(email, password) {
  if (!supabaseClient) return { error: { message: 'Supabase not initialized' } };
  
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email,
      password
    });
    
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Signin error:', error);
    return { data: null, error };
  }
}

/**
 * Helper to resolve page URLs reliably whether the app is hosted
 * at domain root (e.g. https://example.com/pages/...)
 * or in a subdirectory (e.g. http://localhost:5500/preptrack/pages/...).
 */
function getAppPageUrl(pageFileName) {
  const cleanPage = pageFileName.replace(/^\/?(pages\/)?/, '');
  const basePath = window.location.pathname.replace(/\/pages\/.*|\/index\.html.*|\/$/, '');
  return basePath + '/pages/' + cleanPage;
}
window.getAppPageUrl = getAppPageUrl;

/**
 * Logout user
 */
async function signOut() {
  if (!supabaseClient) return;
  await supabaseClient.auth.signOut();
  localStorage.removeItem('preptrack_is_admin');
  localStorage.removeItem('ntc_is_admin');
  localStorage.removeItem('preptrack_is_lecturer');
  localStorage.removeItem('preptrack_user_role');
  localStorage.removeItem('preptrack_lecturer_courses');
  localStorage.removeItem('preptrack_admin_email');
  localStorage.removeItem('ntc_admin_email');
  localStorage.removeItem('preptrack_admin_permissions');
  localStorage.removeItem('ntc_admin_permissions');
  localStorage.removeItem('preptrack_view_mode');
  localStorage.removeItem('ntc_view_mode');
  window.location.href = getAppPageUrl('login.html');
}

/**
 * Get current session/user
 */
async function getCurrentUser() {
  if (!supabaseClient) return null;
  const { data: { session } } = await supabaseClient.auth.getSession();
  return session ? session.user : null;
}

/**
 * Google OAuth Login
 */
async function signInWithGoogle() {
  if (!supabaseClient) return;
  
  // Redirect to the auth callback page so we can check admin role after login
  // Always use a proper http/https URL — Google OAuth does not support file:// redirects
  // Build redirect URL that works whether site is at root or in a subdirectory
  // e.g. http://localhost:5500/NTC-master/ => base = '/NTC-master'
  const basePath = window.location.pathname.replace(/\/pages\/.*|\/index\.html.*|\/$/, '');
  const redirectTo = window.location.origin + basePath + '/pages/auth-callback.html';

  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  if (error) console.error('Google login error:', error);
}

/**
 * Check user role and redirect to the correct page.
 * Called after any login method (email+password or Google OAuth).
 * 
 * NOTE: Server-side Row Level Security (RLS) is the actual security boundary.
 * Setting localStorage keys here is strictly for frontend UI routing and display performance.
 */
async function getUserAccessContext() {
  const SUPER_ADMIN_EMAIL = 'atoopase@gmail.com';
  const empty = {
    user: null,
    profile: null,
    role: 'student',
    isSuperAdmin: false,
    isAdmin: false,
    isLecturer: false,
    isBlocked: false,
    isSuspended: false,
    permissions: [],
    lecturerProfile: null,
    assignedCourses: [],
    assignedSubjectIds: [],
    assignedSubjectNames: []
  };

  if (!supabaseClient) return empty;
  try {
    const { data: { user }, error: userErr } = await supabaseClient.auth.getUser();
    if (userErr || !user) return empty;

    const { data: profile } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    const isBlocked = !!(profile && profile.blocked_until && new Date(profile.blocked_until) > new Date());
    if (user.email === SUPER_ADMIN_EMAIL) {
      return {
        ...empty,
        user,
        profile,
        role: 'super_admin',
        isSuperAdmin: true,
        isAdmin: true,
        permissions: ['manage_students', 'manage_courses', 'manage_lessons', 'manage_past_questions', 'manage_exams', 'manage_attendance', 'view_results', 'manage_admins', 'manage_lecturers']
      };
    }

    if (profile && profile.role === 'admin' && !isBlocked) {
      return {
        ...empty,
        user,
        profile,
        role: 'admin',
        isAdmin: true,
        permissions: Array.isArray(profile.admin_permissions) ? profile.admin_permissions : []
      };
    }

    if (profile && profile.role === 'lecturer') {
      let lecturerProfile = null;
      let assignedCourses = [];
      try {
        const { data: lp } = await supabaseClient
          .from('lecturer_profiles')
          .select('*')
          .eq('user_id', user.id)
          .maybeSingle();
        lecturerProfile = lp || null;
      } catch (e) {}

      const isSuspended = isBlocked || (lecturerProfile ? lecturerProfile.is_active === false : false);
      if (!isSuspended) {
        try {
          const { data: assignments } = await supabaseClient
            .from('lecturer_course_assignments')
            .select('*, subjects(id, name, course_code, programme, academic_level)')
            .eq('lecturer_user_id', user.id)
            .eq('is_active', true);
          assignedCourses = assignments || [];
        } catch (e) {}
      }

      const assignedSubjectIds = Array.from(new Set(assignedCourses.map(a => a.subject_id).filter(Boolean)));
      const assignedSubjectNames = Array.from(new Set(assignedCourses.map(a => a.subjects && a.subjects.name).filter(Boolean)));

      return {
        ...empty,
        user,
        profile,
        role: 'lecturer',
        isLecturer: !isSuspended,
        isBlocked,
        isSuspended,
        lecturerProfile,
        assignedCourses,
        assignedSubjectIds,
        assignedSubjectNames
      };
    }

    return {
      ...empty,
      user,
      profile,
      role: 'student',
      isBlocked
    };
  } catch (e) {
    console.warn('getUserAccessContext error:', e);
    return empty;
  }
}

async function checkAdminAndRedirect(userEmail) {
  const ADMIN_EMAIL = 'atoopase@gmail.com';
  let resolvedRole = 'student';

  try {
    if (userEmail === ADMIN_EMAIL) {
      resolvedRole = 'super_admin';
    } else if (supabaseClient) {
      const ctx = await Promise.race([
        getUserAccessContext(),
        new Promise((resolve) => setTimeout(() => resolve({ role: 'student' }), 5000))
      ]);

      if (ctx.isBlocked || ctx.isSuspended) {
        if (ctx.isSuspended) {
          localStorage.setItem('preptrack_lecturer_suspended', 'true');
        }
        await supabaseClient.auth.signOut().catch(() => {});
        resolvedRole = 'student';
      } else if (ctx.isSuperAdmin) {
        resolvedRole = 'super_admin';
      } else if (ctx.isAdmin) {
        resolvedRole = 'admin';
        const permsJson = JSON.stringify(ctx.permissions || []);
        localStorage.setItem('preptrack_admin_permissions', permsJson);
        localStorage.setItem('ntc_admin_permissions', permsJson);
      } else if (ctx.isLecturer) {
        resolvedRole = 'lecturer';
        localStorage.setItem('preptrack_lecturer_courses', JSON.stringify(ctx.assignedSubjectNames || []));
      }
    }
  } catch (err) {
    console.warn('Role check failed, defaulting to dashboard', err);
  }

  localStorage.setItem('preptrack_user_role', resolvedRole);

  if (resolvedRole === 'super_admin' || resolvedRole === 'admin') {
    localStorage.setItem('preptrack_is_admin', 'true');
    localStorage.setItem('ntc_is_admin', 'true');
    localStorage.removeItem('preptrack_is_lecturer');
    localStorage.setItem('preptrack_admin_email', userEmail);
    localStorage.setItem('ntc_admin_email', userEmail);
    const viewMode = localStorage.getItem('preptrack_view_mode') || localStorage.getItem('ntc_view_mode') || 'admin';
    if (viewMode === 'admin') {
      window.location.href = getAppPageUrl(resolvedRole === 'super_admin' ? 'admin-users.html' : 'admin-lessons.html');
      return;
    }
  } else if (resolvedRole === 'lecturer') {
    localStorage.removeItem('preptrack_is_admin');
    localStorage.removeItem('ntc_is_admin');
    localStorage.removeItem('preptrack_admin_email');
    localStorage.removeItem('ntc_admin_email');
    localStorage.removeItem('preptrack_admin_permissions');
    localStorage.removeItem('ntc_admin_permissions');
    localStorage.setItem('preptrack_is_lecturer', 'true');
    localStorage.setItem('preptrack_view_mode', 'lecturer');
    window.location.href = getAppPageUrl('dashboard.html');
    return;
  } else {
    localStorage.removeItem('preptrack_is_admin');
    localStorage.removeItem('ntc_is_admin');
    localStorage.removeItem('preptrack_is_lecturer');
    localStorage.removeItem('preptrack_lecturer_courses');
    localStorage.removeItem('preptrack_admin_email');
    localStorage.removeItem('ntc_admin_email');
    localStorage.removeItem('preptrack_admin_permissions');
    localStorage.removeItem('ntc_admin_permissions');
  }

  window.location.href = getAppPageUrl('dashboard.html');
}

// --- Database Functions --- //

/**
 * Create user profile after signup
 */
async function createProfile(userId, fullName, phone, email) {
  try {
    // Check if profiles table exists by doing a silent select
    const { error: checkError } = await supabaseClient
      .from('profiles')
      .select('id')
      .eq('id', userId)
      .single();
      
    // We ignore errors here as table might not exist yet, 
    // but we'll try to insert anyway
    const { error } = await supabaseClient
      .from('profiles')
      .upsert({
        id: userId,
        full_name: fullName,
        phone: phone,
        email: email,
        updated_at: new Date().toISOString(),
      });
      
    if (error) {
      console.warn('Could not save profile to DB (table might not exist yet). Will save locally.', error);
      // Fallback for demo purposes if DB not setup
      localStorage.setItem(`user_${userId}_profile`, JSON.stringify({ fullName, phone, email }));
    }
  } catch (err) {
    console.warn('Profile creation failed', err);
  }
}

/**
 * Get user profile data
 */
async function getProfile(userId) {
  try {
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();
      
    if (error) throw error;
    if (!data) throw new Error('Profile not found');
    
    // We know dob, school, and phone are failing to persist properly on the backend.
    // So we explicitly override the backend's response with our local cache for these specific fields if they exist locally.
    const localData = JSON.parse(localStorage.getItem(`user_${userId}_profile`) || '{}');
    if (localData.dob) data.dob = localData.dob;
    if (localData.school) data.school = localData.school;
    if (localData.phone) data.phone = localData.phone;
    
    return data;
  } catch (error) {
    // Fallback if DB not setup
    const localData = localStorage.getItem(`user_${userId}_profile`);
    if (localData) return JSON.parse(localData);
    return null;
  }
}

/**
 * Update a user's profile in the database.
 */
async function updateProfile(userId, fields) {
  try {
    // Filter out fields that don't exist in the profiles schema or have issues saving
    const safeFields = { ...fields };
    const { dob, school, phone } = safeFields;
    delete safeFields.dob;
    delete safeFields.school;
    delete safeFields.phone;

    const { error } = await supabaseClient
      .from('profiles')
      .upsert({ id: userId, ...safeFields });
      
    if (error) throw error;
    
    // Persist dob, school, and phone locally
    const localData = JSON.parse(localStorage.getItem(`user_${userId}_profile`) || '{}');
    if (dob !== undefined) localData.dob = dob;
    if (school !== undefined) localData.school = school;
    if (phone !== undefined) localData.phone = phone;
    localStorage.setItem(`user_${userId}_profile`, JSON.stringify(localData));

    return { error: null };
  } catch (error) {
    console.error('Profile update failed:', error);
    return { error };
  }
}

/**
 * Check if a student has already submitted a specific scheduled exam.
 * Returns true if a duplicate submission exists.
 */
async function checkDuplicateSubmission(userId, scheduledExamId) {
  try {
    if (!supabaseClient) return false;
    const { data, error } = await supabaseClient
      .from('student_exam_submissions')
      .select('id')
      .eq('user_id', userId)
      .eq('scheduled_exam_id', scheduledExamId)
      .maybeSingle();
    if (error) throw error;
    return !!data; // true = duplicate exists
  } catch (error) {
    console.warn('Could not check duplicate submission:', error);
    return false; // fail open — allow exam to proceed
  }
}

/**
 * Record that a student has submitted a scheduled exam.
 * Uses UPSERT with the unique constraint so it is idempotent.
 */
async function recordSubmission(userId, scheduledExamId) {
  try {
    if (!supabaseClient) return;
    const { error } = await supabaseClient
      .from('student_exam_submissions')
      .upsert({ user_id: userId, scheduled_exam_id: scheduledExamId }, { onConflict: 'user_id,scheduled_exam_id' });
    if (error) throw error;
  } catch (error) {
    console.warn('Could not record submission:', error);
  }
}

/**
 * Save exam result
 */
async function saveExamResult(userId, examData) {
  try {
    const { error } = await supabaseClient
      .from('exam_results')
      .insert({
        user_id: userId,
        scheduled_exam_id: examData.isScheduled ? (examData.scheduledExamId || examData.id) : null,
        title: examData.title || examData.subject,
        subject: examData.subject,
        score: examData.score,
        total: examData.total,
        percentage: examData.percentage,
        time_used: String(examData.timeUsed),
        created_at: new Date().toISOString()
      });
      
    if (error) throw error;
    return true;
  } catch (error) {
    console.warn('Could not save exam to DB. Saving locally.', error);
    // Fallback local storage
    const results = JSON.parse(localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results') || '[]');
    results.push({ ...examData, userId, date: new Date().toISOString() });
    localStorage.setItem('ntc_exam_results', JSON.stringify(results)); localStorage.setItem('preptrack_exam_results', JSON.stringify(results));
    return true;
  }
}

/**
 * Get user's exam history from Supabase.
 * Falls back to localStorage if DB is unavailable.
 */
async function getExamHistory(userId) {
  let dbResults = [];
  try {
    if (supabaseClient) {
      const { data, error } = await supabaseClient
        .from('exam_results')
        .select('id, title, subject, score, total, percentage, time_used, scheduled_exam_id, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
        
      if (!error) {
        dbResults = (data || []).map(r => ({
          id: r.id,
          title: r.title || r.subject,
          subject: r.subject,
          score: r.score,
          total: r.total,
          percentage: r.percentage,
          timeUsed: r.time_used,
          scheduledExamId: r.scheduled_exam_id,
          date: r.created_at
        }));
      }
    }
  } catch (error) {
    console.warn('DB fetch error for exam history:', error);
  }
  
  // Always check local storage as well for offline/unsynced exams
  const localRaw = JSON.parse(localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results') || '[]');
  const localResults = localRaw.filter(r => !userId || r.userId === userId);
  
  // Merge avoiding duplicates
  const allResults = [...dbResults];
  localResults.forEach(localItem => {
    const exists = allResults.some(dbItem => {
      // If they share an ID and it's not null, it's a match
      if (dbItem.id && localItem.id && dbItem.id === localItem.id) return true;
      // Or if their dates match exactly
      return new Date(dbItem.date).getTime() === new Date(localItem.date).getTime();
    });
    if (!exists) {
      allResults.push(localItem);
    }
  });
  
  return allResults.sort((a, b) => new Date(b.date) - new Date(a.date));
}

// --- Subject Functions --- //

// --- Subject & Course Persistent Storage --- //

const DEFAULT_SYSTEM_SUBJECTS = [
  { id: "415718a9-73a2-4b8d-b149-af72ae9f801b", name: "English language" },
  { id: "70ff49de-ee1a-404e-8026-93e57099dd6c", name: "Mathematics" },
  { id: "23a159a7-a2a4-484f-b07a-2fd60f43b997", name: "French" },
  { id: "3f259e90-19c4-4514-827d-0190346bcf08", name: "History" },
  { id: "b42dea7f-ae1c-44fc-99b8-cd6e62b705be", name: "Geography" },
  { id: "62eaf060-fe0d-4c13-90f2-d78f23c0f3ca", name: "General Professional Knowledge (GPK)" },
  { id: "f82c949f-e918-4685-81c5-8fdffee1998c", name: "Grade-Level Specialism Pedagogy" },
  { id: "25bf9c78-de15-477b-9cfc-f204605406a8", name: "Subject Content Knowledge" },
  { id: "68848472-e20d-4db5-97ce-14aba703af78", name: "Social studies" },
  { id: "51b3c836-7c2e-4c7f-8928-b7bbcfe4e86a", name: "Integrated Science" },
  { id: "93e2b273-ade6-4f4f-ae78-77e2b72c76c3", name: "Physics" },
  { id: "1fbeb6b5-b745-4599-9a58-4ea38e7668d7", name: "Biology" },
  { id: "f624d93f-f6d3-46fd-8dea-49317beb87a0", name: "Chemistry" },
  { id: "495a3ad0-26de-42b6-bca9-718c23d61b63", name: "RME" },
  { id: "d9eedb28-edc7-4d4d-8191-b951cb86f337", name: "BDT" },
  { id: "d178ae07-79f0-4060-9d87-61ce8a87b743", name: "ICT" }
];

function getDeletedCourseKeys() {
  try {
    const list = JSON.parse(localStorage.getItem('preptrack_deleted_courses') || '[]');
    return new Set(list.map(k => String(k).trim().toLowerCase()));
  } catch (e) {
    return new Set();
  }
}

function addDeletedCourseKey(id, name) {
  try {
    const list = JSON.parse(localStorage.getItem('preptrack_deleted_courses') || '[]');
    const set = new Set(list.map(k => String(k).trim().toLowerCase()));
    if (id) set.add(String(id).trim().toLowerCase());
    if (name) set.add(String(name).trim().toLowerCase());
    localStorage.setItem('preptrack_deleted_courses', JSON.stringify(Array.from(set)));
  } catch (e) {}
}

function removeDeletedCourseKey(name, id) {
  try {
    const list = JSON.parse(localStorage.getItem('preptrack_deleted_courses') || '[]');
    const targetName = (name || '').trim().toLowerCase();
    const targetId = (id || '').toString().trim().toLowerCase();
    const filtered = list.filter(k => {
      const lower = String(k).trim().toLowerCase();
      return lower !== targetName && lower !== targetId;
    });
    localStorage.setItem('preptrack_deleted_courses', JSON.stringify(filtered));
  } catch (e) {}
}

/**
 * Fetch all subjects - guaranteed permanent with deleted course tombstones
 */
async function getSubjects() {
  const deletedKeys = getDeletedCourseKeys();
  let subjects = [];
  let fetchedFromDb = false;

  try {
    if (supabaseClient) {
      const { data, error } = await supabaseClient
        .from('subjects')
        .select('*')
        .order('name', { ascending: true });
        
      if (!error && Array.isArray(data) && data.length > 0) {
        subjects = data;
        fetchedFromDb = true;
      }
    }
  } catch (error) {
    console.warn('Could not fetch subjects from DB:', error);
  }

  // If DB returned nothing or is offline, load from master persistent list
  if (!fetchedFromDb || subjects.length === 0) {
    try {
      const master = JSON.parse(localStorage.getItem('preptrack_master_courses') || 'null');
      if (Array.isArray(master) && master.length > 0) {
        subjects = master;
      } else {
        subjects = DEFAULT_SYSTEM_SUBJECTS.filter(s => !deletedKeys.has(s.name.trim().toLowerCase()) && !deletedKeys.has(s.id.trim().toLowerCase()));
      }
    } catch (e) {
      subjects = DEFAULT_SYSTEM_SUBJECTS.filter(s => !deletedKeys.has(s.name.trim().toLowerCase()) && !deletedKeys.has(s.id.trim().toLowerCase()));
    }
  }

  // Merge locally created courses from preptrack_subjects
  try {
    const localCourses = JSON.parse(localStorage.getItem('preptrack_subjects') || '[]');
    localCourses.forEach(lc => {
      if (lc && lc.name && !subjects.some(s => s.name.trim().toLowerCase() === lc.name.trim().toLowerCase())) {
        subjects.push(lc);
      }
    });
  } catch (e) {}

  // CRITICAL: Filter out any course that has been deleted so it NEVER returns after restart
  subjects = subjects.filter(s => {
    if (!s || !s.name) return false;
    const nameKey = s.name.trim().toLowerCase();
    const idKey = (s.id || '').toString().trim().toLowerCase();
    return !deletedKeys.has(nameKey) && !deletedKeys.has(idKey);
  });

  // Persist the clean master list so additions and deletions survive restarts!
  try {
    localStorage.setItem('preptrack_master_courses', JSON.stringify(subjects));
    localStorage.setItem('preptrack_subjects_cache', JSON.stringify(subjects));
  } catch (e) {}

  return subjects;
}

/**
 * Add a new subject - permanently stored in Supabase and local master list
 */
async function addSubject(name) {
  const cleanName = (name || '').trim();
  if (!cleanName) return { data: null, error: new Error('Subject name cannot be empty') };

  // Re-allow if previously deleted
  removeDeletedCourseKey(cleanName);

  let newSubject = null;
  let dbError = null;

  try {
    if (supabaseClient) {
      const { data, error } = await supabaseClient
        .from('subjects')
        .insert([{ name: cleanName }])
        .select()
        .single();
        
      if (!error && data) {
        newSubject = data;
      } else {
        dbError = error;
      }
    }
  } catch (error) {
    dbError = error;
    console.warn('Supabase addSubject error:', error);
  }

  if (!newSubject) {
    // Generate persistent UUID or timestamped ID for fallback
    newSubject = {
      id: 'course-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      name: cleanName
    };
  }

  // Permanently save to master course lists
  try {
    let local = JSON.parse(localStorage.getItem('preptrack_subjects') || '[]');
    if (!local.some(c => c.name.toLowerCase() === cleanName.toLowerCase())) {
      local.push(newSubject);
      localStorage.setItem('preptrack_subjects', JSON.stringify(local));
    }

    let master = JSON.parse(localStorage.getItem('preptrack_master_courses') || '[]');
    if (!master.some(c => c.name.toLowerCase() === cleanName.toLowerCase())) {
      master.push(newSubject);
      localStorage.setItem('preptrack_master_courses', JSON.stringify(master));
    }
  } catch (e) {}

  return { data: newSubject, error: null };
}

/**
 * Update an existing subject
 */
async function updateSubject(id, name) {
  const cleanName = (name || '').trim();
  try {
    if (supabaseClient && id && !String(id).startsWith('course-')) {
      await supabaseClient
        .from('subjects')
        .update({ name: cleanName })
        .eq('id', id);
    }
  } catch (error) {
    console.warn('Failed to update subject in DB:', error);
  }

  // Update local stores
  try {
    let local = JSON.parse(localStorage.getItem('preptrack_subjects') || '[]');
    local = local.map(c => c.id === id ? { ...c, name: cleanName } : c);
    localStorage.setItem('preptrack_subjects', JSON.stringify(local));

    let master = JSON.parse(localStorage.getItem('preptrack_master_courses') || '[]');
    master = master.map(c => c.id === id ? { ...c, name: cleanName } : c);
    localStorage.setItem('preptrack_master_courses', JSON.stringify(master));
  } catch (e) {}

  return { data: { id, name: cleanName }, error: null };
}

/**
 * Delete a subject permanently - will NEVER return after restart
 */
async function deleteSubject(id, name) {
  const courseId = id ? String(id).trim() : '';
  const courseName = name ? String(name).trim() : '';

  // 1. Mark permanently deleted in tombstone list so it NEVER returns from Supabase or fallback
  addDeletedCourseKey(courseId, courseName);

  // 2. Remove permanently from local storage stores
  try {
    const scrub = (key) => {
      try {
        let items = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(items)) {
          items = items.filter(c => {
            if (!c) return false;
            if (typeof c === 'string') {
              const str = c.trim().toLowerCase();
              return str !== courseName.toLowerCase() && str !== courseId.toLowerCase();
            }
            const matchId = courseId && String(c.id || '').trim().toLowerCase() === courseId.toLowerCase();
            const matchName = courseName && String(c.name || '').trim().toLowerCase() === courseName.toLowerCase();
            return !matchId && !matchName;
          });
          localStorage.setItem(key, JSON.stringify(items));
        }
      } catch (e) {}
    };

    scrub('preptrack_subjects');
    scrub('preptrack_master_courses');
    scrub('preptrack_subjects_cache');
    scrub('preptrack_selected_courses');
  } catch (e) {}

  // 3. Attempt database deletion in Supabase
  try {
    if (supabaseClient) {
      // First clean up preferences that might have a foreign key reference
      if (courseId) {
        try {
          await supabaseClient
            .from('student_course_preferences')
            .delete()
            .eq('subject_id', courseId);
        } catch (pe) {}
      }

      // Delete by ID
      if (courseId && !courseId.startsWith('course-')) {
        await supabaseClient
          .from('subjects')
          .delete()
          .eq('id', courseId);
      }

      // Also delete by name in case of name match
      if (courseName) {
        await supabaseClient
          .from('subjects')
          .delete()
          .eq('name', courseName);

        await supabaseClient
          .from('subjects')
          .delete()
          .ilike('name', courseName);
      }
    }
  } catch (error) {
    console.warn('Supabase DB delete failed (tombstone will ensure it stays deleted):', error);
  }

  return { error: null };
}

// --- Scheduled Exams Functions --- //

// --- Admin Functions --- //

/**
 * Get all student profiles (scoped by RLS: super admin sees all, lecturer sees assigned courses)
 */
async function getAllStudents() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('*')
      .neq('email', 'atoopase@gmail.com')
      .or('role.is.null,role.eq.student')
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch students:', error);
    return { data: null, error };
  }
}

/**
 * Get all exam results (admin only)
 */
async function getAllExamResults() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('exam_results')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch all exam results:', error);
    return { data: null, error };
  }
}

/**
 * Delete a student's profile (removes all their app data)
 */
async function deleteStudentProfile(userId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    // Delete exam results first (FK may not cascade)
    await supabaseClient.from('exam_results').delete().eq('user_id', userId);
    // Delete profile
    const { error } = await supabaseClient.from('profiles').delete().eq('id', userId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to delete student:', error);
    return { error };
  }
}

/**
 * Block a student until a given ISO date string.
 * Sets the blocked_until column on the profiles table.
 */
async function blockStudent(userId, blockedUntil) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('profiles')
      .update({ blocked_until: blockedUntil })
      .eq('id', userId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to block student:', error);
    return { error };
  }
}

/**
 * Unblock a student by clearing the blocked_until column.
 */
async function unblockStudent(userId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('profiles')
      .update({ blocked_until: null })
      .eq('id', userId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to unblock student:', error);
    return { error };
  }
}

// --- Scheduled Exams Functions --- //

/**
 * Fetch all scheduled exams
 */
async function getScheduledExams() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('scheduled_exams')
      .select('*')
      .order('start_time', { ascending: true });
      
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Failed to fetch scheduled exams:', error);
    return [];
  }
}

/**
 * Create a scheduled exam
 */
async function createScheduledExam(examData) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('scheduled_exams')
      .insert([examData])
      .select()
      .single();
      
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to create scheduled exam:', error);
    return { data: null, error };
  }
}

/**
 * Update a scheduled exam
 */
async function updateScheduledExam(id, examData) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('scheduled_exams')
      .update(examData)
      .eq('id', id)
      .select()
      .single();
      
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to update scheduled exam:', error);
    return { data: null, error };
  }
}

/**
 * Delete a scheduled exam
 */
async function deleteScheduledExam(id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('scheduled_exams')
      .delete()
      .eq('id', id);
      
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to delete scheduled exam:', error);
    return { error };
  }
}

/**
 * Get rankings for a specific scheduled exam (uses safe RPC if available, else direct join)
 */
async function getExamRankings(scheduled_exam_id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    try {
      const { data: rpcData, error: rpcErr } = await supabaseClient.rpc('get_exam_rankings_safe', {
        p_scheduled_exam_id: scheduled_exam_id
      });
      if (!rpcErr && Array.isArray(rpcData)) {
        return rpcData.map(r => ({
          id: r.id,
          user_id: r.user_id,
          percentage: r.percentage,
          profiles: { full_name: r.full_name }
        }));
      }
    } catch (rpcCatch) {}

    const { data, error } = await supabaseClient
      .from('exam_results')
      .select('id, user_id, percentage, profiles(full_name)')
      .eq('scheduled_exam_id', scheduled_exam_id)
      .order('percentage', { ascending: false });
      
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Failed to fetch exam rankings:', error);
    return [];
  }
}

/**
 * Get public display names safely (for lesson comments) without exposing emails/profiles
 */
async function getPublicDisplayNames(userIds = null) {
  try {
    if (!supabaseClient) return [];
    try {
      const { data: rpcData, error: rpcErr } = await supabaseClient.rpc('get_display_names_for_ids', {
        p_user_ids: Array.isArray(userIds) && userIds.length ? userIds : null
      });
      if (!rpcErr && Array.isArray(rpcData)) return rpcData;
    } catch (rpcCatch) {}

    const { data } = await supabaseClient.from('profiles').select('id, full_name');
    return data || [];
  } catch (e) {
    return [];
  }
}

// Export functions for global use
window.supaAuth = {
  signUp,
  signIn,
  signOut,
  getCurrentUser,
  getUserAccessContext,
  signInWithGoogle,
  checkAdminAndRedirect,
  getAppPageUrl
};

// --- Lesson CRUD & File Upload --- //

let _lessonsExtendedColsSupported = null;
let _pqExtendedColsSupported = null;

function isMissingColumnError(error) {
  if (!error) return false;
  const msg = String(error.message || error.details || error.hint || '').toLowerCase();
  const code = String(error.code || '');
  return code === '42703' || code === 'PGRST204' ||
    (msg.includes('column') && (msg.includes('does not exist') || msg.includes('could not find')));
}

function extractStoragePath(storagePathOrUrl) {
  if (!storagePathOrUrl) return null;
  const str = String(storagePathOrUrl).trim();
  const marker = '/storage/v1/object/public/lesson-materials/';
  const idx = str.indexOf(marker);
  if (idx !== -1) {
    return decodeURIComponent(str.slice(idx + marker.length).split('?')[0]);
  }
  if (!/^https?:\/\//i.test(str)) {
    return str;
  }
  return null;
}

/**
 * Delete a file from the lesson-materials storage bucket
 */
async function deleteStorageFile(storagePathOrUrl) {
  try {
    if (!supabaseClient) return { error: null };
    const path = extractStoragePath(storagePathOrUrl);
    if (!path) return { error: null };
    const { error } = await supabaseClient.storage
      .from('lesson-materials')
      .remove([path]);
    if (error) console.warn('Storage cleanup warning:', error.message || error);
    return { error: error || null };
  } catch (error) {
    console.warn('Storage cleanup error:', error);
    return { error };
  }
}

/**
 * Upload a lesson/resource file to Supabase Storage with real progress tracking.
 */
async function uploadLessonFile(file, subject, onProgress) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const folder = (subject || 'General').replace(/[^a-zA-Z0-9/_-]/g, '_');
    const filePath = `${folder}/${Date.now()}_${safeName}`;
    const contentType = file.type || (safeName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

    let uploaded = false;
    if (typeof XMLHttpRequest !== 'undefined' && typeof onProgress === 'function') {
      try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session && session.access_token) {
          const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
          const uploadUrl = `${SUPABASE_URL}/storage/v1/object/lesson-materials/${encodedPath}`;
          await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', uploadUrl, true);
            xhr.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
            xhr.setRequestHeader('apikey', SUPABASE_KEY);
            xhr.setRequestHeader('x-upsert', 'false');
            xhr.setRequestHeader('Content-Type', contentType);
            xhr.upload.onprogress = (evt) => {
              if (evt.lengthComputable && evt.total > 0) {
                const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
                onProgress(pct);
              }
            };
            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) {
                onProgress(100);
                resolve();
              } else {
                let errMsg = `Upload failed (${xhr.status})`;
                try {
                  const body = JSON.parse(xhr.responseText);
                  errMsg = body.message || body.error || errMsg;
                } catch (e) {}
                reject(new Error(errMsg));
              }
            };
            xhr.onerror = () => reject(new Error('Network error while uploading file.'));
            xhr.send(file);
          });
          uploaded = true;
        }
      } catch (xhrErr) {
        // If XHR failed due to auth/storage rejection, rethrow; only fallback if session missing
        throw xhrErr;
      }
    }

    if (!uploaded) {
      const { error } = await supabaseClient.storage
        .from('lesson-materials')
        .upload(filePath, file, { contentType, upsert: false });
      if (error) throw error;
      if (typeof onProgress === 'function') onProgress(100);
    }

    const { data: { publicUrl } } = supabaseClient.storage
      .from('lesson-materials')
      .getPublicUrl(filePath);

    return { url: publicUrl, path: filePath, error: null };
  } catch (error) {
    console.error('Upload failed:', error);
    return { url: null, path: null, error };
  }
}

/**
 * Upload an avatar image to Supabase Storage
 */
async function uploadAvatar(userId, file) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const ext = file.name.split('.').pop();
    const filePath = `avatars/${userId}_${Date.now()}.${ext}`;

    const { data, error } = await supabaseClient.storage
      .from('lesson-materials')
      .upload(filePath, file, { contentType: file.type, upsert: true });

    if (error) throw error;

    const { data: { publicUrl } } = supabaseClient.storage
      .from('lesson-materials')
      .getPublicUrl(filePath);

    return { url: publicUrl, error: null };
  } catch (error) {
    console.error('Avatar upload failed:', error);
    return { url: null, error };
  }
}

function buildResourceMetaObject(input) {
  return {
    category: input.category,
    source_type: input.source_type,
    storage_path: input.storage_path,
    drive_url: input.drive_url,
    embed_url: input.embed_url,
    drive_doc_type: input.drive_doc_type,
    file_name: input.file_name,
    file_size: input.file_size,
    mime_type: input.mime_type,
    status: input.status
  };
}

function normalizeResourceHelper(row, defaults = {}) {
  if (window.PrepTrackDocs && window.PrepTrackDocs.normalizeResourceRow) {
    return window.PrepTrackDocs.normalizeResourceRow(row, defaults);
  }
  return {
    ...row,
    subject: row.subject || row.topic,
    title: row.title || row.subtopic,
    media_type: row.media_type || row.type,
    category: row.category || defaults.category || 'Lesson Materials',
    status: row.status || 'published'
  };
}

/**
 * Create a lesson record in the database
 */
async function createLesson(input) {
  const {
    subject, title, description, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status
  } = input;
  const dbType = ['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text';
  const bodyContent = content !== undefined && content !== null ? content : (description || '');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    if (_lessonsExtendedColsSupported !== false) {
      const payload = {
        topic: subject,
        subtopic: title,
        type: dbType,
        media_url: media_url || drive_url || null,
        content: bodyContent,
        category: category || 'Lesson Materials',
        source_type: source_type || (dbType === 'pdf' ? 'pdf_upload' : (media_url ? 'link' : 'text')),
        storage_path: storage_path || null,
        drive_url: drive_url || null,
        embed_url: embed_url || null,
        drive_doc_type: drive_doc_type || null,
        file_name: file_name || null,
        file_size: file_size || null,
        mime_type: mime_type || null,
        status: status === 'draft' ? 'draft' : 'published'
      };
      const { data, error } = await supabaseClient
        .from('lessons')
        .insert([payload])
        .select()
        .single();
      if (!error) {
        _lessonsExtendedColsSupported = true;
        return { data: normalizeResourceHelper(data), error: null };
      }
      if (!isMissingColumnError(error)) throw error;
      _lessonsExtendedColsSupported = false;
    }

    // Fallback for unmigrated schema: encode extended metadata in content header
    const encodedContent = window.PrepTrackDocs
      ? window.PrepTrackDocs.encodeMetaHeader(buildResourceMetaObject({
        category: category || 'Lesson Materials',
        source_type,
        storage_path,
        drive_url,
        embed_url,
        drive_doc_type,
        file_name,
        file_size,
        mime_type,
        status: status === 'draft' ? 'draft' : 'published'
      }), bodyContent)
      : bodyContent;

    const { data, error } = await supabaseClient
      .from('lessons')
      .insert([{ topic: subject, subtopic: title, type: dbType, media_url: media_url || drive_url || null, content: encodedContent }])
      .select()
      .single();
    if (error) throw error;
    return { data: normalizeResourceHelper(data), error: null };
  } catch (error) {
    console.error('Failed to create lesson:', error);
    return { data: null, error };
  }
}

/**
 * Update an existing lesson record in the database
 */
async function updateLesson(id, input) {
  const {
    subject, title, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status, old_storage_path
  } = input;
  const dbType = media_type === undefined
    ? undefined
    : (['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    let resultData = null;
    if (_lessonsExtendedColsSupported !== false) {
      const payload = {};
      if (subject !== undefined) payload.topic = subject;
      if (title !== undefined) payload.subtopic = title;
      if (dbType !== undefined) payload.type = dbType;
      if (media_url !== undefined) payload.media_url = media_url;
      if (content !== undefined) payload.content = content;
      if (category !== undefined) payload.category = category;
      if (source_type !== undefined) payload.source_type = source_type;
      if (storage_path !== undefined) payload.storage_path = storage_path;
      if (drive_url !== undefined) payload.drive_url = drive_url;
      if (embed_url !== undefined) payload.embed_url = embed_url;
      if (drive_doc_type !== undefined) payload.drive_doc_type = drive_doc_type;
      if (file_name !== undefined) payload.file_name = file_name;
      if (file_size !== undefined) payload.file_size = file_size;
      if (mime_type !== undefined) payload.mime_type = mime_type;
      if (status !== undefined) payload.status = status;
      payload.updated_at = new Date().toISOString();

      const { data, error } = await supabaseClient
        .from('lessons')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (!error) {
        _lessonsExtendedColsSupported = true;
        resultData = normalizeResourceHelper(data);
      } else if (!isMissingColumnError(error)) {
        throw error;
      } else {
        _lessonsExtendedColsSupported = false;
      }
    }

    if (!resultData) {
      const payload = {};
      if (subject !== undefined) payload.topic = subject;
      if (title !== undefined) payload.subtopic = title;
      if (dbType !== undefined) payload.type = dbType;
      if (media_url !== undefined) payload.media_url = media_url;

      const hasMetaUpdate = [category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status].some(v => v !== undefined);
      if (content !== undefined || hasMetaUpdate) {
        let existingMeta = {};
        let existingBody = '';
        const { data: existing } = await supabaseClient.from('lessons').select('content').eq('id', id).maybeSingle();
        if (existing && window.PrepTrackDocs) {
          const decoded = window.PrepTrackDocs.decodeMetaHeader(existing.content);
          existingMeta = decoded.meta || {};
          existingBody = decoded.body || '';
        }
        const mergedMeta = {
          ...existingMeta,
          ...buildResourceMetaObject({ category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status })
        };
        Object.keys(mergedMeta).forEach(k => {
          if (input[k] === null) delete mergedMeta[k];
        });
        const nextBody = content !== undefined ? content : existingBody;
        payload.content = window.PrepTrackDocs
          ? window.PrepTrackDocs.encodeMetaHeader(mergedMeta, nextBody)
          : nextBody;
      }

      const { data, error } = await supabaseClient
        .from('lessons')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      resultData = normalizeResourceHelper(data);
    }

    if (old_storage_path && old_storage_path !== storage_path) {
      await deleteStorageFile(old_storage_path);
    }
    return { data: resultData, error: null };
  } catch (error) {
    console.error('Failed to update lesson:', error);
    return { data: null, error };
  }
}

/**
 * Fetch all lessons (published only by default; pass { includeDrafts: true } for admin)
 */
async function getLessons(options = {}) {
  const includeDrafts = !!(options && options.includeDrafts);
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let data = null;
    if (_lessonsExtendedColsSupported !== false) {
      const res = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status, created_at, updated_at')
        .order('created_at', { ascending: false });
      if (!res.error) {
        _lessonsExtendedColsSupported = true;
        data = res.data;
      } else if (isMissingColumnError(res.error)) {
        _lessonsExtendedColsSupported = false;
      } else {
        throw res.error;
      }
    }

    if (data === null) {
      const res = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, created_at')
        .order('created_at', { ascending: false });
      if (res.error) throw res.error;
      data = res.data;
    }

    const normalized = (data || [])
      .filter(l => !isPastQuestionFallbackRow(l))
      .map(l => normalizeResourceHelper(l, { category: 'Lesson Materials' }))
      .filter(l => includeDrafts || l.status !== 'draft');
    return { data: normalized, error: null };
  } catch (error) {
    console.error('Failed to fetch lessons:', error);
    return { data: null, error };
  }
}

/**
 * Delete a lesson by ID (and clean up uploaded Storage file if applicable)
 */
async function deleteLesson(id, storageHintOrUrl) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient.from('lessons').delete().eq('id', id);
    if (error) throw error;
    if (storageHintOrUrl) {
      await deleteStorageFile(storageHintOrUrl);
    }
    return { error: null };
  } catch (error) {
    console.error('Failed to delete lesson:', error);
    return { error };
  }
}

// --- Social Features (Likes & Comments for Lessons) --- //

/**
 * Toggle a like for a lesson
 */
async function toggleLessonLike(lessonId, userId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    
    // Check if already liked
    const { data: existing, error: selectError } = await supabaseClient
      .from('lesson_likes')
      .select('id')
      .eq('lesson_id', lessonId)
      .eq('user_id', userId)
      .maybeSingle();
      
    if (selectError) throw selectError;
    
    if (existing) {
      // Unlike
      const { error: deleteError } = await supabaseClient
        .from('lesson_likes')
        .delete()
        .eq('id', existing.id);
      if (deleteError) throw deleteError;
      return { action: 'unliked', error: null };
    } else {
      // Like
      const { error: insertError } = await supabaseClient
        .from('lesson_likes')
        .insert({ lesson_id: lessonId, user_id: userId });
      if (insertError) throw insertError;
      return { action: 'liked', error: null };
    }
  } catch (error) {
    console.error('Failed to toggle like:', error);
    return { error };
  }
}

/**
 * Fetch all likes for a specific lesson
 */
async function getLessonLikes(lessonId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lesson_likes')
      .select('user_id')
      .eq('lesson_id', lessonId);
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch likes:', error);
    return { data: [], error };
  }
}

/**
 * Fetch all likes for all lessons (for bulk loading)
 */
async function getAllLessonLikes() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lesson_likes')
      .select('lesson_id, user_id');
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch all likes:', error);
    return { data: [], error };
  }
}

/**
 * Add a comment (or reply) to a lesson
 */
async function addLessonComment(lessonId, userId, content, parentId = null) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const payload = {
      lesson_id: lessonId,
      user_id: userId,
      content: content
    };
    if (parentId) payload.parent_id = parentId;
    
    const { data, error } = await supabaseClient
      .from('lesson_comments')
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to add comment:', error);
    return { data: null, error };
  }
}

/**
 * Fetch all comments for a specific lesson
 */
async function getLessonComments(lessonId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lesson_comments')
      .select('*')
      .eq('lesson_id', lessonId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch comments:', error);
    return { data: [], error };
  }
}

/**
 * Fetch all comments for all lessons (for bulk loading)
 */
async function getAllLessonComments() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    // We fetch user profile info directly via a join if possible, but since users are in auth.users, 
    // we fetch comments and we'll map the profile info client side or rely on existing profile map.
    const { data, error } = await supabaseClient
      .from('lesson_comments')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch all comments:', error);
    return { data: [], error };
  }
}

// --- Past Questions CRUD & Social (Native table with lessons-table fallback) --- //

const PQ_META_REGEX = /^\[\[PQ(?:\|year=([^\]]*))?\]\]\r?\n?/;
let _pastQuestionsTableExists = null;

function isPastQuestionFallbackRow(row) {
  return typeof (row && row.content) === 'string' && PQ_META_REGEX.test(row.content);
}

function encodePastQuestionFallbackContent(year, content) {
  const cleanYear = (year || '').toString().trim();
  const cleanContent = content || '';
  const header = cleanYear ? `[[PQ|year=${cleanYear}]]` : '[[PQ]]';
  return cleanContent ? `${header}\n${cleanContent}` : header;
}

function decodePastQuestionFallbackRow(row) {
  const rawContent = (row && row.content) || '';
  const match = rawContent.match(PQ_META_REGEX);
  const year = match && match[1] ? match[1].trim() : '';
  const withoutPqHeader = rawContent.replace(PQ_META_REGEX, '');
  const normalized = normalizeResourceHelper(
    { ...row, content: withoutPqHeader },
    { category: 'Past Questions' }
  );
  return {
    ...normalized,
    year,
    category: normalized.category || 'Past Questions',
    _storage: 'lessons'
  };
}

function isMissingRelationError(error) {
  if (!error) return false;
  const msg = String(error.message || error.details || error.hint || '').toLowerCase();
  const code = String(error.code || '');
  return code === '42P01' || code === 'PGRST205' ||
    msg.includes('does not exist') || msg.includes('could not find the table');
}

async function uploadPastQuestionFile(file, subject, onProgress) {
  return uploadLessonFile(file, `Past_Questions/${subject || 'General'}`, onProgress);
}

async function createPastQuestion(input) {
  const {
    subject, title, year, description, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status
  } = input;
  const dbType = ['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text';
  const bodyContent = content !== undefined && content !== null ? content : (description || '');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    if (_pastQuestionsTableExists !== false) {
      if (_pqExtendedColsSupported !== false) {
        const extPayload = {
          subject,
          title,
          year: (year || '').trim() || null,
          type: dbType,
          media_url: media_url || drive_url || null,
          content: bodyContent,
          category: category || 'Past Questions',
          source_type: source_type || (dbType === 'pdf' ? 'pdf_upload' : (media_url ? 'link' : 'text')),
          storage_path: storage_path || null,
          drive_url: drive_url || null,
          embed_url: embed_url || null,
          drive_doc_type: drive_doc_type || null,
          file_name: file_name || null,
          file_size: file_size || null,
          mime_type: mime_type || null,
          status: status === 'draft' ? 'draft' : 'published'
        };
        const { data, error } = await supabaseClient
          .from('past_questions')
          .insert([extPayload])
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          _pqExtendedColsSupported = true;
          return { data: { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' }, error: null };
        }
        if (isMissingRelationError(error)) {
          _pastQuestionsTableExists = false;
        } else if (isMissingColumnError(error)) {
          _pqExtendedColsSupported = false;
        } else {
          throw error;
        }
      }

      if (_pastQuestionsTableExists !== false) {
        const encodedBody = window.PrepTrackDocs
          ? window.PrepTrackDocs.encodeMetaHeader(buildResourceMetaObject({
            category: category || 'Past Questions',
            source_type,
            storage_path,
            drive_url,
            embed_url,
            drive_doc_type,
            file_name,
            file_size,
            mime_type,
            status: status === 'draft' ? 'draft' : 'published'
          }), bodyContent)
          : bodyContent;
        const { data, error } = await supabaseClient
          .from('past_questions')
          .insert([{ subject, title, year: (year || '').trim() || null, type: dbType, media_url: media_url || drive_url || null, content: encodedBody }])
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          return { data: { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' }, error: null };
        }
        if (!isMissingRelationError(error)) throw error;
        _pastQuestionsTableExists = false;
      }
    }

    const metaWrapped = window.PrepTrackDocs
      ? window.PrepTrackDocs.encodeMetaHeader(buildResourceMetaObject({
        category: category || 'Past Questions',
        source_type,
        storage_path,
        drive_url,
        embed_url,
        drive_doc_type,
        file_name,
        file_size,
        mime_type,
        status: status === 'draft' ? 'draft' : 'published'
      }), bodyContent)
      : bodyContent;
    const fallbackContent = encodePastQuestionFallbackContent(year, metaWrapped);
    const { data, error } = await supabaseClient
      .from('lessons')
      .insert([{ topic: subject, subtopic: title, type: dbType, media_url: media_url || drive_url || null, content: fallbackContent }])
      .select()
      .single();
    if (error) throw error;
    return { data: decodePastQuestionFallbackRow(data), error: null };
  } catch (error) {
    console.error('Failed to create past question:', error);
    return { data: null, error };
  }
}

async function updatePastQuestion(id, input, storageHint) {
  const {
    subject, title, year, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status, old_storage_path
  } = input;
  const dbType = media_type === undefined
    ? undefined
    : (['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    let resultData = null;

    if (storageHint !== 'lessons' && _pastQuestionsTableExists !== false) {
      if (_pqExtendedColsSupported !== false) {
        const payload = {};
        if (subject !== undefined) payload.subject = subject;
        if (title !== undefined) payload.title = title;
        if (year !== undefined) payload.year = (year || '').trim() || null;
        if (dbType !== undefined) payload.type = dbType;
        if (media_url !== undefined) payload.media_url = media_url;
        if (content !== undefined) payload.content = content;
        if (category !== undefined) payload.category = category;
        if (source_type !== undefined) payload.source_type = source_type;
        if (storage_path !== undefined) payload.storage_path = storage_path;
        if (drive_url !== undefined) payload.drive_url = drive_url;
        if (embed_url !== undefined) payload.embed_url = embed_url;
        if (drive_doc_type !== undefined) payload.drive_doc_type = drive_doc_type;
        if (file_name !== undefined) payload.file_name = file_name;
        if (file_size !== undefined) payload.file_size = file_size;
        if (mime_type !== undefined) payload.mime_type = mime_type;
        if (status !== undefined) payload.status = status;
        payload.updated_at = new Date().toISOString();

        const { data, error } = await supabaseClient
          .from('past_questions')
          .update(payload)
          .eq('id', id)
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          _pqExtendedColsSupported = true;
          resultData = { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' };
        } else if (isMissingRelationError(error)) {
          _pastQuestionsTableExists = false;
        } else if (isMissingColumnError(error)) {
          _pqExtendedColsSupported = false;
        } else {
          throw error;
        }
      }

      if (!resultData && _pastQuestionsTableExists !== false) {
        const payload = {};
        if (subject !== undefined) payload.subject = subject;
        if (title !== undefined) payload.title = title;
        if (year !== undefined) payload.year = (year || '').trim() || null;
        if (dbType !== undefined) payload.type = dbType;
        if (media_url !== undefined) payload.media_url = media_url;

        const hasMetaUpdate = [category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status].some(v => v !== undefined);
        if (content !== undefined || hasMetaUpdate) {
          let existingMeta = {};
          let existingBody = '';
          const { data: existing } = await supabaseClient.from('past_questions').select('content').eq('id', id).maybeSingle();
          if (existing && window.PrepTrackDocs) {
            const decoded = window.PrepTrackDocs.decodeMetaHeader(existing.content);
            existingMeta = decoded.meta || {};
            existingBody = decoded.body || '';
          }
          const mergedMeta = {
            ...existingMeta,
            ...buildResourceMetaObject({ category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status })
          };
          Object.keys(mergedMeta).forEach(k => {
            if (input[k] === null) delete mergedMeta[k];
          });
          const nextBody = content !== undefined ? content : existingBody;
          payload.content = window.PrepTrackDocs
            ? window.PrepTrackDocs.encodeMetaHeader(mergedMeta, nextBody)
            : nextBody;
        }

        const { data, error } = await supabaseClient
          .from('past_questions')
          .update(payload)
          .eq('id', id)
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          resultData = { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' };
        } else if (!isMissingRelationError(error)) {
          throw error;
        } else {
          _pastQuestionsTableExists = false;
        }
      }
    }

    if (!resultData) {
      const fallbackPayload = {};
      if (subject !== undefined) fallbackPayload.topic = subject;
      if (title !== undefined) fallbackPayload.subtopic = title;
      if (dbType !== undefined) fallbackPayload.type = dbType;
      if (media_url !== undefined) fallbackPayload.media_url = media_url;
      const hasMetaUpdate = [category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status].some(v => v !== undefined);

      if (content !== undefined || year !== undefined || hasMetaUpdate) {
        let existingYear = '';
        let existingBody = '';
        let existingMeta = {};
        const { data: existing } = await supabaseClient
          .from('lessons')
          .select('content')
          .eq('id', id)
          .maybeSingle();
        if (existing) {
          const raw = (existing.content || '').replace(PQ_META_REGEX, '');
          const pqMatch = (existing.content || '').match(PQ_META_REGEX);
          existingYear = pqMatch && pqMatch[1] ? pqMatch[1].trim() : '';
          if (window.PrepTrackDocs) {
            const dec = window.PrepTrackDocs.decodeMetaHeader(raw);
            existingMeta = dec.meta || {};
            existingBody = dec.body || '';
          } else {
            existingBody = raw;
          }
        }
        const mergedMeta = {
          ...existingMeta,
          ...buildResourceMetaObject({ category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status })
        };
        Object.keys(mergedMeta).forEach(k => {
          if (input[k] === null) delete mergedMeta[k];
        });
        const nextBody = content !== undefined ? content : existingBody;
        const metaWrapped = window.PrepTrackDocs
          ? window.PrepTrackDocs.encodeMetaHeader(mergedMeta, nextBody)
          : nextBody;
        fallbackPayload.content = encodePastQuestionFallbackContent(
          year !== undefined ? year : existingYear,
          metaWrapped
        );
      }

      const { data, error } = await supabaseClient
        .from('lessons')
        .update(fallbackPayload)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      resultData = decodePastQuestionFallbackRow(data);
    }

    if (old_storage_path && old_storage_path !== storage_path) {
      await deleteStorageFile(old_storage_path);
    }
    return { data: resultData, error: null };
  } catch (error) {
    console.error('Failed to update past question:', error);
    return { data: null, error };
  }
}

async function getPastQuestions(options = {}) {
  const includeDrafts = !!(options && options.includeDrafts);
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    let items = [];
    if (_pastQuestionsTableExists !== false) {
      let pqData = null;
      if (_pqExtendedColsSupported !== false) {
        const res = await supabaseClient
          .from('past_questions')
          .select('id, subject, title, year, type, media_url, content, category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status, created_at, updated_at')
          .order('created_at', { ascending: false });
        if (!res.error) {
          _pastQuestionsTableExists = true;
          _pqExtendedColsSupported = true;
          pqData = res.data;
        } else if (isMissingRelationError(res.error)) {
          _pastQuestionsTableExists = false;
        } else if (isMissingColumnError(res.error)) {
          _pqExtendedColsSupported = false;
        } else {
          throw res.error;
        }
      }

      if (pqData === null && _pastQuestionsTableExists !== false) {
        const res = await supabaseClient
          .from('past_questions')
          .select('id, subject, title, year, type, media_url, content, created_at')
          .order('created_at', { ascending: false });
        if (!res.error) {
          _pastQuestionsTableExists = true;
          pqData = res.data;
        } else if (isMissingRelationError(res.error)) {
          _pastQuestionsTableExists = false;
        } else {
          throw res.error;
        }
      }

      if (Array.isArray(pqData)) {
        items = pqData.map(row => ({
          ...normalizeResourceHelper(row, { category: 'Past Questions' }),
          _storage: 'past_questions'
        }));
      }
    }

    // Also fetch any tagged entries in lessons (fallback storage or pre-migration items)
    let lessonRows = null;
    if (_lessonsExtendedColsSupported !== false) {
      const lRes = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status, created_at, updated_at')
        .ilike('content', '[[PQ%')
        .order('created_at', { ascending: false });
      if (!lRes.error) {
        lessonRows = lRes.data;
      } else if (isMissingColumnError(lRes.error)) {
        _lessonsExtendedColsSupported = false;
      }
    }
    if (lessonRows === null) {
      const lRes = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, created_at')
        .ilike('content', '[[PQ%')
        .order('created_at', { ascending: false });
      if (!lRes.error) {
        lessonRows = lRes.data;
      } else if (_pastQuestionsTableExists === false) {
        throw lRes.error;
      }
    }

    if (Array.isArray(lessonRows)) {
      const fallbackItems = lessonRows.filter(isPastQuestionFallbackRow).map(decodePastQuestionFallbackRow);
      const seenIds = new Set(items.map(i => i.id));
      fallbackItems.forEach(fi => {
        if (!seenIds.has(fi.id)) items.push(fi);
      });
    }

    if (!includeDrafts) {
      items = items.filter(i => i.status !== 'draft');
    }

    items.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return { data: items, error: null };
  } catch (error) {
    console.error('Failed to fetch past questions:', error);
    return { data: null, error };
  }
}

async function deletePastQuestion(id, storageHint, storagePathOrUrl) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    if (storageHint !== 'lessons' && _pastQuestionsTableExists !== false) {
      const { error } = await supabaseClient.from('past_questions').delete().eq('id', id);
      if (!error) {
        if (storagePathOrUrl) await deleteStorageFile(storagePathOrUrl);
        return { error: null };
      }
      if (!isMissingRelationError(error)) throw error;
      _pastQuestionsTableExists = false;
    }
    const { error } = await supabaseClient.from('lessons').delete().eq('id', id);
    if (error) throw error;
    if (storagePathOrUrl) await deleteStorageFile(storagePathOrUrl);
    return { error: null };
  } catch (error) {
    console.error('Failed to delete past question:', error);
    return { error };
  }
}

async function togglePastQuestionLike(itemId, userId, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    return toggleLessonLike(itemId, userId);
  }
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: existing, error: selectError } = await supabaseClient
      .from('past_question_likes')
      .select('id')
      .eq('past_question_id', itemId)
      .eq('user_id', userId)
      .maybeSingle();

    if (selectError) {
      if (isMissingRelationError(selectError)) return toggleLessonLike(itemId, userId);
      throw selectError;
    }

    if (existing) {
      const { error: deleteError } = await supabaseClient
        .from('past_question_likes')
        .delete()
        .eq('id', existing.id);
      if (deleteError) throw deleteError;
      return { action: 'unliked', error: null };
    } else {
      const { error: insertError } = await supabaseClient
        .from('past_question_likes')
        .insert({ past_question_id: itemId, user_id: userId });
      if (insertError) throw insertError;
      return { action: 'liked', error: null };
    }
  } catch (error) {
    console.error('Failed to toggle past question like:', error);
    return { error };
  }
}

async function getAllPastQuestionLikes() {
  let likes = [];
  try {
    if (supabaseClient && _pastQuestionsTableExists !== false) {
      const { data, error } = await supabaseClient
        .from('past_question_likes')
        .select('past_question_id, user_id');
      if (!error && data) {
        likes = data.map(l => ({ ...l, lesson_id: l.past_question_id }));
      }
    }
  } catch (e) {}
  const lessonLikesRes = await getAllLessonLikes();
  if (lessonLikesRes && Array.isArray(lessonLikesRes.data)) {
    likes = likes.concat(lessonLikesRes.data);
  }
  return { data: likes, error: null };
}

async function addPastQuestionComment(itemId, userId, content, parentId = null, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    return addLessonComment(itemId, userId, content, parentId);
  }
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const payload = {
      past_question_id: itemId,
      user_id: userId,
      content
    };
    if (parentId) payload.parent_id = parentId;
    const { data, error } = await supabaseClient
      .from('past_question_comments')
      .insert(payload)
      .select()
      .single();
    if (error) {
      if (isMissingRelationError(error)) return addLessonComment(itemId, userId, content, parentId);
      throw error;
    }
    return { data: { ...data, lesson_id: data.past_question_id }, error: null };
  } catch (error) {
    console.error('Failed to add past question comment:', error);
    return { data: null, error };
  }
}

async function getPastQuestionComments(itemId, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    return getLessonComments(itemId);
  }
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('past_question_comments')
      .select('*')
      .eq('past_question_id', itemId)
      .order('created_at', { ascending: true });
    if (error) {
      if (isMissingRelationError(error)) return getLessonComments(itemId);
      throw error;
    }
    return { data: (data || []).map(c => ({ ...c, lesson_id: c.past_question_id })), error: null };
  } catch (error) {
    console.error('Failed to fetch past question comments:', error);
    return { data: [], error };
  }
}

async function getAllPastQuestionComments() {
  let comments = [];
  try {
    if (supabaseClient && _pastQuestionsTableExists !== false) {
      const { data, error } = await supabaseClient
        .from('past_question_comments')
        .select('*')
        .order('created_at', { ascending: true });
      if (!error && data) {
        comments = data.map(c => ({ ...c, lesson_id: c.past_question_id }));
      }
    }
  } catch (e) {}
  const lessonCommentsRes = await getAllLessonComments();
  if (lessonCommentsRes && Array.isArray(lessonCommentsRes.data)) {
    comments = comments.concat(lessonCommentsRes.data);
  }
  return { data: comments, error: null };
}

async function deletePastQuestionComment(commentId, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    if (!supabaseClient) return { error: new Error('Supabase not initialized') };
    return supabaseClient.from('lesson_comments').delete().eq('id', commentId);
  }
  if (!supabaseClient) return { error: new Error('Supabase not initialized') };
  const res = await supabaseClient.from('past_question_comments').delete().eq('id', commentId);
  if (res.error && isMissingRelationError(res.error)) {
    return supabaseClient.from('lesson_comments').delete().eq('id', commentId);
  }
  return res;
}

// --- Multi-Lecturer, Enrollments, Assessments & Audit Helpers --- //

/**
 * Create a new lecturer account via ephemeral Supabase client (preserves Super Admin session)
 * and register their lecturer_profiles row.
 */
async function createLecturerAccount({ email, password, fullName, staffId, phone, department, title }) {
  try {
    if (!supabaseClient || typeof supabase === 'undefined') throw new Error('Supabase not initialized');
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();
    const cleanStaffId = String(staffId || '').trim();
    if (!cleanEmail || !password || !cleanName || !cleanStaffId) {
      throw new Error('Full Name, Email, Temporary Password, and Staff ID are required.');
    }
    if (password.length < 6) {
      throw new Error('Temporary password must be at least 6 characters.');
    }

    // Check if profile with email already exists
    const { data: existingProf } = await supabaseClient
      .from('profiles')
      .select('id, email, role')
      .ilike('email', cleanEmail)
      .maybeSingle();
    if (existingProf) {
      throw new Error('A user with this email already exists. Use "Associate Existing User" instead.');
    }

    // Ephemeral client with persistSession:false so Super Admin stays signed in
    const ephemeralClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    const { data: signUpData, error: signUpErr } = await ephemeralClient.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          full_name: cleanName,
          phone: phone || null,
          staff_id: cleanStaffId
        }
      }
    });
    if (signUpErr) throw signUpErr;
    const newUser = signUpData && signUpData.user;
    if (!newUser || !newUser.id) {
      throw new Error('Account created, but no user ID returned from Supabase Auth.');
    }

    const { data: { user: currentAdmin } } = await supabaseClient.auth.getUser();

    // Ensure profiles row exists with role='lecturer'
    const { error: profErr } = await supabaseClient
      .from('profiles')
      .upsert({
        id: newUser.id,
        full_name: cleanName,
        email: cleanEmail,
        phone: phone || null,
        staff_id: cleanStaffId,
        department: department || null,
        role: 'lecturer',
        admin_permissions: [],
        updated_at: new Date().toISOString()
      });
    if (profErr) throw profErr;

    const { data: lpData, error: lpErr } = await supabaseClient
      .from('lecturer_profiles')
      .upsert({
        user_id: newUser.id,
        staff_id: cleanStaffId,
        full_name: cleanName,
        email: cleanEmail,
        phone: phone || null,
        department: department || null,
        title: title || 'Lecturer',
        is_active: true,
        created_by: currentAdmin ? currentAdmin.id : null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' })
      .select()
      .single();
    if (lpErr) throw lpErr;

    return { data: lpData, error: null };
  } catch (error) {
    console.error('Failed to create lecturer account:', error);
    return { data: null, error };
  }
}

async function associateLecturerProfile({ userId, staffId, fullName, email, phone, department, title }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user: currentAdmin } } = await supabaseClient.auth.getUser();

    const { error: profErr } = await supabaseClient
      .from('profiles')
      .update({
        role: 'lecturer',
        staff_id: staffId,
        full_name: fullName,
        department: department || null,
        admin_permissions: [],
        updated_at: new Date().toISOString()
      })
      .eq('id', userId);
    if (profErr) throw profErr;

    const { data, error } = await supabaseClient
      .from('lecturer_profiles')
      .upsert({
        user_id: userId,
        staff_id: staffId,
        full_name: fullName,
        email,
        phone: phone || null,
        department: department || null,
        title: title || 'Lecturer',
        is_active: true,
        created_by: currentAdmin ? currentAdmin.id : null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' })
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to associate lecturer profile:', error);
    return { data: null, error };
  }
}

async function getLecturersWithAssignments() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const [{ data: lecturers, error: lErr }, { data: assignments, error: aErr }] = await Promise.all([
      supabaseClient.from('lecturer_profiles').select('*').order('full_name'),
      supabaseClient
        .from('lecturer_course_assignments')
        .select('*, subjects(id, name, course_code, programme, academic_level)')
        .order('academic_year', { ascending: false })
    ]);
    if (lErr) throw lErr;
    if (aErr) throw aErr;

    const byLecturer = new Map();
    (assignments || []).forEach(a => {
      if (!byLecturer.has(a.lecturer_user_id)) byLecturer.set(a.lecturer_user_id, []);
      byLecturer.get(a.lecturer_user_id).push(a);
    });

    const enriched = (lecturers || []).map(l => ({
      ...l,
      assignments: byLecturer.get(l.user_id) || []
    }));
    return { data: enriched, error: null };
  } catch (error) {
    console.error('Failed to load lecturers:', error);
    return { data: null, error };
  }
}

async function updateLecturerProfile(userId, fields) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lecturer_profiles')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;

    const profSync = {};
    if (fields.full_name !== undefined) profSync.full_name = fields.full_name;
    if (fields.staff_id !== undefined) profSync.staff_id = fields.staff_id;
    if (fields.department !== undefined) profSync.department = fields.department;
    if (fields.phone !== undefined) profSync.phone = fields.phone;
    if (Object.keys(profSync).length > 0) {
      await supabaseClient.from('profiles').update(profSync).eq('id', userId);
    }
    return { data, error: null };
  } catch (error) {
    console.error('Failed to update lecturer:', error);
    return { data: null, error };
  }
}

async function toggleLecturerActive(userId, isActive) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lecturer_profiles')
      .update({ is_active: !!isActive, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to toggle lecturer status:', error);
    return { data: null, error };
  }
}

async function assignLecturerCourse({ lecturerUserId, subjectId, programme, academicLevel, semester, academicYear }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user: currentAdmin } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('lecturer_course_assignments')
      .upsert({
        lecturer_user_id: lecturerUserId,
        subject_id: subjectId,
        programme: (programme || 'General').trim(),
        academic_level: (academicLevel || 'All Levels').trim(),
        semester: (semester || 'Semester 1').trim(),
        academic_year: (academicYear || '2025/2026').trim(),
        is_active: true,
        assigned_by: currentAdmin ? currentAdmin.id : null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'lecturer_user_id,subject_id,academic_year,semester,programme,academic_level' })
      .select('*, subjects(id, name, course_code)')
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to assign course to lecturer:', error);
    return { data: null, error };
  }
}

async function updateLecturerAssignment(assignmentId, fields) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lecturer_course_assignments')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', assignmentId)
      .select('*, subjects(id, name, course_code)')
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function removeLecturerAssignment(assignmentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('lecturer_course_assignments')
      .delete()
      .eq('id', assignmentId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    return { error };
  }
}

async function getStudentCourseEnrollments(filters = {}) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let query = supabaseClient
      .from('student_course_preferences')
      .select('*, subjects(id, name, course_code, programme, academic_level)');
    if (filters.userId) query = query.eq('user_id', filters.userId);
    if (filters.subjectId) query = query.eq('subject_id', filters.subjectId);
    const { data, error } = await query;
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.error('Failed to fetch student enrollments:', error);
    return { data: [], error };
  }
}

async function enrollStudentInCourse({ userId, subjectId, academicYear, semester, programme, academicLevel }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user: currentActor } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('student_course_preferences')
      .upsert({
        user_id: userId,
        subject_id: subjectId,
        academic_year: academicYear || '2025/2026',
        semester: semester || 'Semester 1',
        programme: programme || null,
        academic_level: academicLevel || null,
        enrollment_status: 'active',
        enrolled_by: currentActor ? currentActor.id : null
      }, { onConflict: 'user_id,subject_id' })
      .select('*, subjects(id, name)')
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to enroll student:', error);
    return { data: null, error };
  }
}

async function removeStudentEnrollment(enrollmentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('student_course_preferences')
      .delete()
      .eq('id', enrollmentId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    return { error };
  }
}

async function updateStudentAcademicMeta(userId, fields) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('profiles')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', userId)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function getCourseAssessments(filters = {}) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let query = supabaseClient
      .from('course_assessments')
      .select('*')
      .order('assessment_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (filters.subjectId) query = query.eq('subject_id', filters.subjectId);
    if (filters.academicYear) query = query.eq('academic_year', filters.academicYear);
    if (filters.semester) query = query.eq('semester', filters.semester);
    const { data, error } = await query;
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.warn('getCourseAssessments:', error.message || error);
    return { data: [], error };
  }
}

async function createCourseAssessment(payload) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('course_assessments')
      .insert([{ ...payload, lecturer_id: payload.lecturer_id || (user ? user.id : null) }])
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to create assessment:', error);
    return { data: null, error };
  }
}

async function updateCourseAssessment(id, updates) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('course_assessments')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function finalizeCourseAssessment(id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('course_assessments')
      .update({
        is_finalized: true,
        is_published: true,
        finalized_at: new Date().toISOString(),
        finalized_by: user ? user.id : null,
        updated_at: new Date().toISOString()
      })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    // Also lock individual score rows
    await supabaseClient
      .from('student_assessment_scores')
      .update({ is_finalized: true })
      .eq('assessment_id', id);
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function deleteCourseAssessment(id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient.from('course_assessments').delete().eq('id', id);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    return { error };
  }
}

async function getAssessmentScores(assessmentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('student_assessment_scores')
      .select('*')
      .eq('assessment_id', assessmentId);
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    return { data: [], error };
  }
}

async function getStudentAssessmentScores(studentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('student_assessment_scores')
      .select('*, course_assessments(*)')
      .eq('student_id', studentId)
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.warn('getStudentAssessmentScores:', error.message || error);
    return { data: [], error };
  }
}

async function upsertAssessmentScores(rows) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const payload = (rows || []).map(r => ({
      assessment_id: r.assessment_id,
      student_id: r.student_id,
      marks_obtained: Number(r.marks_obtained),
      lecturer_comment: r.lecturer_comment || null,
      recorded_by: user ? user.id : null
    }));
    const { data, error } = await supabaseClient
      .from('student_assessment_scores')
      .upsert(payload, { onConflict: 'assessment_id,student_id' })
      .select();
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.error('Failed to save assessment scores:', error);
    return { data: null, error };
  }
}

async function markManualAttendance({ sessionId, courseId, studentId, fullName, indexNumber, attendanceStatus, notes }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const status = ['present', 'absent', 'late'].includes(attendanceStatus) ? attendanceStatus : 'present';
    const verificationStatus = status === 'absent' ? 'rejected' : 'verified';
    const { data, error } = await supabaseClient
      .from('attendance_submissions')
      .upsert({
        session_id: sessionId,
        course_id: courseId || null,
        user_id: studentId,
        full_name: fullName || 'Student',
        index_number: indexNumber || 'N/A',
        attendance_status: status,
        verification_status: verificationStatus,
        is_within_radius: status !== 'absent',
        marked_by: user ? user.id : null,
        notes: notes || null,
        submitted_at: new Date().toISOString()
      }, { onConflict: 'session_id,user_id' })
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to mark attendance:', error);
    return { data: null, error };
  }
}

async function getAcademicAuditLogs(options = {}) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let query = supabaseClient
      .from('academic_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(options.limit || 100);
    if (options.actorId) query = query.eq('actor_id', options.actorId);
    if (options.courseId) query = query.eq('course_id', options.courseId);
    const { data, error } = await query;
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.warn('getAcademicAuditLogs:', error.message || error);
    return { data: [], error };
  }
}

window.PrepTrackGrade = {
  getGrade(percentage) {
    const pct = Number(percentage);
    if (!Number.isFinite(pct)) return '—';
    if (pct >= 80) return 'A1';
    if (pct >= 70) return 'B2';
    if (pct >= 65) return 'B3';
    if (pct >= 60) return 'C4';
    if (pct >= 55) return 'C5';
    if (pct >= 50) return 'C6';
    if (pct >= 45) return 'D7';
    if (pct >= 40) return 'E8';
    return 'F9';
  },
  getGradeBadgeClass(percentage) {
    const pct = Number(percentage);
    if (!Number.isFinite(pct)) return 'grade-c';
    if (pct >= 75) return 'grade-a';
    if (pct >= 60) return 'grade-b';
    if (pct >= 50) return 'grade-c';
    return 'grade-d';
  }
};

window.supaDB = {
  createProfile,
  getProfile,
  updateProfile,
  saveExamResult,
  getExamHistory,
  checkDuplicateSubmission,
  recordSubmission,
  getSubjects,
  addSubject,
  updateSubject,
  deleteSubject,
  getAllStudents,
  getAllExamResults,
  deleteStudentProfile,
  blockStudent,
  unblockStudent,
  getScheduledExams,
  createScheduledExam,
  updateScheduledExam,
  deleteScheduledExam,
  getExamRankings,
  getPublicDisplayNames,
  createLecturerAccount,
  associateLecturerProfile,
  getLecturersWithAssignments,
  updateLecturerProfile,
  toggleLecturerActive,
  assignLecturerCourse,
  updateLecturerAssignment,
  removeLecturerAssignment,
  getStudentCourseEnrollments,
  enrollStudentInCourse,
  removeStudentEnrollment,
  updateStudentAcademicMeta,
  getCourseAssessments,
  createCourseAssessment,
  updateCourseAssessment,
  finalizeCourseAssessment,
  deleteCourseAssessment,
  getAssessmentScores,
  getStudentAssessmentScores,
  upsertAssessmentScores,
  markManualAttendance,
  getAcademicAuditLogs,
  uploadLessonFile,
  deleteStorageFile,
  uploadAvatar,
  createLesson,
  updateLesson,
  getLessons,
  deleteLesson,
  toggleLessonLike,
  getLessonLikes,
  addLessonComment,
  getLessonComments,
  getAllLessonLikes,
  getAllLessonComments,
  uploadPastQuestionFile,
  createPastQuestion,
  updatePastQuestion,
  getPastQuestions,
  deletePastQuestion,
  togglePastQuestionLike,
  getAllPastQuestionLikes,
  addPastQuestionComment,
  getPastQuestionComments,
  getAllPastQuestionComments,
  deletePastQuestionComment
};

/**
 * Check if the current admin has a specific granular permission.
 * Super admin (atoopase@gmail.com) always returns true.
 * 
 * SECURITY NOTE:
 * Frontend permission checks are DISPLAY-ONLY security (used to hide/disable UI controls).
 * Actual data protection, mutations, and query restrictions are strictly enforced server-side
 * via PostgreSQL Row Level Security (RLS) policies and security definer functions in Supabase.
 */
window.hasAdminPermission = function(feature) {
  const adminEmail = localStorage.getItem('preptrack_admin_email') || localStorage.getItem('ntc_admin_email');
  if (adminEmail === 'atoopase@gmail.com') return true;

  const userRole = localStorage.getItem('preptrack_user_role');
  const isLecturer = userRole === 'lecturer' || localStorage.getItem('preptrack_is_lecturer') === 'true';
  if (isLecturer) {
    return ['manage_students', 'manage_users', 'manage_attendance', 'manage_exams', 'view_results'].includes(feature);
  }
  
  try {
    const rawPerms = localStorage.getItem('preptrack_admin_permissions') || localStorage.getItem('ntc_admin_permissions');
    const perms = JSON.parse(rawPerms || '[]');
    // Support aliases for permissions
    if (feature === 'manage_students' || feature === 'manage_users') {
      return perms.includes('manage_students') || perms.includes('manage_users');
    }
    if (feature === 'manage_materials' || feature === 'manage_lessons') {
      return perms.includes('manage_materials') || perms.includes('manage_lessons');
    }
    if (feature === 'manage_past_questions') {
      return perms.includes('manage_past_questions') || perms.includes('manage_materials') || perms.includes('manage_lessons');
    }
    return perms.includes(feature);
  } catch (e) {
    return false;
  }
};
=======
// ============================================
// PREPTRACK - Supabase Integration
// Connects to Supabase backend for Auth & DB
// ============================================

// Configuration provided in prompt
const SUPABASE_URL = 'https://wyaadzxbuvaehxvxikgw.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind5YWFkenhidXZhZWh4dnhpa2d3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA5NjYxMDUsImV4cCI6MjA5NjU0MjEwNX0.fktLQXecCzaFxp9Dco0XppEoMjpPdTlypYzVA1RGlQI';

// Initialize Supabase Client
// Note: Requires supabase-js library to be loaded in HTML via CDN:
// <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
let supabaseClient = null;

function initSupabase() {
  if (typeof supabase !== 'undefined') {
    supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  } else {
    console.error('Supabase library not loaded. Please include the CDN script in HTML.');
  }
}

// Initialize on load
initSupabase();
// Expose live reference functions globally
window.getSupabaseClient = function() { return supabaseClient; };
// Also set window.supabaseClient for legacy references
Object.defineProperty(window, 'supabaseClient', {
  get: function() { return supabaseClient; },
  configurable: true
});

// --- Auth Functions --- //

/**
 * Register a new user
 */
async function signUp(email, password, fullName, phone) {
  if (!supabaseClient) return { error: { message: 'Supabase not initialized' } };
  
  try {
    const { data, error } = await supabaseClient.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          phone: phone
        }
      }
    });
    
    if (error) throw error;
    
    // Create profile record if signup was successful
    if (data.user) {
      await createProfile(data.user.id, fullName, phone, email);
    }
    
    return { data, error: null };
  } catch (error) {
    console.error('Signup error:', error);
    return { data: null, error };
  }
}

/**
 * Login existing user
 */
async function signIn(email, password) {
  if (!supabaseClient) return { error: { message: 'Supabase not initialized' } };
  
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email,
      password
    });
    
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Signin error:', error);
    return { data: null, error };
  }
}

/**
 * Helper to resolve page URLs reliably whether the app is hosted
 * at domain root (e.g. https://example.com/pages/...)
 * or in a subdirectory (e.g. http://localhost:5500/preptrack/pages/...).
 */
function getAppPageUrl(pageFileName) {
  const cleanPage = pageFileName.replace(/^\/?(pages\/)?/, '');
  const basePath = window.location.pathname.replace(/\/pages\/.*|\/index\.html.*|\/$/, '');
  return basePath + '/pages/' + cleanPage;
}
window.getAppPageUrl = getAppPageUrl;

/**
 * Logout user
 */
async function signOut() {
  if (!supabaseClient) return;
  await supabaseClient.auth.signOut();
  localStorage.removeItem('preptrack_is_admin');
  localStorage.removeItem('ntc_is_admin');
  localStorage.removeItem('preptrack_is_lecturer');
  localStorage.removeItem('preptrack_user_role');
  localStorage.removeItem('preptrack_lecturer_courses');
  localStorage.removeItem('preptrack_admin_email');
  localStorage.removeItem('ntc_admin_email');
  localStorage.removeItem('preptrack_admin_permissions');
  localStorage.removeItem('ntc_admin_permissions');
  localStorage.removeItem('preptrack_view_mode');
  localStorage.removeItem('ntc_view_mode');
  window.location.href = getAppPageUrl('login.html');
}

/**
 * Get current session/user
 */
async function getCurrentUser() {
  if (!supabaseClient) return null;
  const { data: { session } } = await supabaseClient.auth.getSession();
  return session ? session.user : null;
}

/**
 * Google OAuth Login
 */
async function signInWithGoogle() {
  if (!supabaseClient) return;
  
  // Redirect to the auth callback page so we can check admin role after login
  // Always use a proper http/https URL — Google OAuth does not support file:// redirects
  // Build redirect URL that works whether site is at root or in a subdirectory
  // e.g. http://localhost:5500/NTC-master/ => base = '/NTC-master'
  const basePath = window.location.pathname.replace(/\/pages\/.*|\/index\.html.*|\/$/, '');
  const redirectTo = window.location.origin + basePath + '/pages/auth-callback.html';

  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  if (error) console.error('Google login error:', error);
}

/**
 * Check user role and redirect to the correct page.
 * Called after any login method (email+password or Google OAuth).
 * 
 * NOTE: Server-side Row Level Security (RLS) is the actual security boundary.
 * Setting localStorage keys here is strictly for frontend UI routing and display performance.
 */
async function getUserAccessContext() {
  const SUPER_ADMIN_EMAIL = 'atoopase@gmail.com';
  const empty = {
    user: null,
    profile: null,
    role: 'student',
    isSuperAdmin: false,
    isAdmin: false,
    isLecturer: false,
    isBlocked: false,
    isSuspended: false,
    permissions: [],
    lecturerProfile: null,
    assignedCourses: [],
    assignedSubjectIds: [],
    assignedSubjectNames: []
  };

  if (!supabaseClient) return empty;
  try {
    const { data: { user }, error: userErr } = await supabaseClient.auth.getUser();
    if (userErr || !user) return empty;

    const { data: profile } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    const isBlocked = !!(profile && profile.blocked_until && new Date(profile.blocked_until) > new Date());
    if (user.email === SUPER_ADMIN_EMAIL) {
      return {
        ...empty,
        user,
        profile,
        role: 'super_admin',
        isSuperAdmin: true,
        isAdmin: true,
        permissions: ['manage_students', 'manage_courses', 'manage_lessons', 'manage_past_questions', 'manage_exams', 'manage_attendance', 'view_results', 'manage_admins', 'manage_lecturers']
      };
    }

    if (profile && profile.role === 'admin' && !isBlocked) {
      return {
        ...empty,
        user,
        profile,
        role: 'admin',
        isAdmin: true,
        permissions: Array.isArray(profile.admin_permissions) ? profile.admin_permissions : []
      };
    }

    if (profile && profile.role === 'lecturer') {
      let lecturerProfile = null;
      let assignedCourses = [];
      try {
        const { data: lp } = await supabaseClient
          .from('lecturer_profiles')
          .select('*')
          .eq('user_id', user.id)
          .maybeSingle();
        lecturerProfile = lp || null;
      } catch (e) {}

      const isSuspended = isBlocked || (lecturerProfile ? lecturerProfile.is_active === false : false);
      if (!isSuspended) {
        try {
          const { data: assignments } = await supabaseClient
            .from('lecturer_course_assignments')
            .select('*, subjects(id, name, course_code, programme, academic_level)')
            .eq('lecturer_user_id', user.id)
            .eq('is_active', true);
          assignedCourses = assignments || [];
        } catch (e) {}
      }

      const assignedSubjectIds = Array.from(new Set(assignedCourses.map(a => a.subject_id).filter(Boolean)));
      const assignedSubjectNames = Array.from(new Set(assignedCourses.map(a => a.subjects && a.subjects.name).filter(Boolean)));

      return {
        ...empty,
        user,
        profile,
        role: 'lecturer',
        isLecturer: !isSuspended,
        isBlocked,
        isSuspended,
        lecturerProfile,
        assignedCourses,
        assignedSubjectIds,
        assignedSubjectNames
      };
    }

    return {
      ...empty,
      user,
      profile,
      role: 'student',
      isBlocked
    };
  } catch (e) {
    console.warn('getUserAccessContext error:', e);
    return empty;
  }
}

async function checkAdminAndRedirect(userEmail) {
  const ADMIN_EMAIL = 'atoopase@gmail.com';
  let resolvedRole = 'student';

  try {
    if (userEmail === ADMIN_EMAIL) {
      resolvedRole = 'super_admin';
    } else if (supabaseClient) {
      const ctx = await Promise.race([
        getUserAccessContext(),
        new Promise((resolve) => setTimeout(() => resolve({ role: 'student' }), 5000))
      ]);

      if (ctx.isBlocked || ctx.isSuspended) {
        if (ctx.isSuspended) {
          localStorage.setItem('preptrack_lecturer_suspended', 'true');
        }
        await supabaseClient.auth.signOut().catch(() => {});
        resolvedRole = 'student';
      } else if (ctx.isSuperAdmin) {
        resolvedRole = 'super_admin';
      } else if (ctx.isAdmin) {
        resolvedRole = 'admin';
        const permsJson = JSON.stringify(ctx.permissions || []);
        localStorage.setItem('preptrack_admin_permissions', permsJson);
        localStorage.setItem('ntc_admin_permissions', permsJson);
      } else if (ctx.isLecturer) {
        resolvedRole = 'lecturer';
        localStorage.setItem('preptrack_lecturer_courses', JSON.stringify(ctx.assignedSubjectNames || []));
      }
    }
  } catch (err) {
    console.warn('Role check failed, defaulting to dashboard', err);
  }

  localStorage.setItem('preptrack_user_role', resolvedRole);

  if (resolvedRole === 'super_admin' || resolvedRole === 'admin') {
    localStorage.setItem('preptrack_is_admin', 'true');
    localStorage.setItem('ntc_is_admin', 'true');
    localStorage.removeItem('preptrack_is_lecturer');
    localStorage.setItem('preptrack_admin_email', userEmail);
    localStorage.setItem('ntc_admin_email', userEmail);
    const viewMode = localStorage.getItem('preptrack_view_mode') || localStorage.getItem('ntc_view_mode') || 'admin';
    if (viewMode === 'admin') {
      window.location.href = getAppPageUrl(resolvedRole === 'super_admin' ? 'admin-users.html' : 'admin-lessons.html');
      return;
    }
  } else if (resolvedRole === 'lecturer') {
    localStorage.removeItem('preptrack_is_admin');
    localStorage.removeItem('ntc_is_admin');
    localStorage.removeItem('preptrack_admin_email');
    localStorage.removeItem('ntc_admin_email');
    localStorage.removeItem('preptrack_admin_permissions');
    localStorage.removeItem('ntc_admin_permissions');
    localStorage.setItem('preptrack_is_lecturer', 'true');
    localStorage.setItem('preptrack_view_mode', 'lecturer');
    window.location.href = getAppPageUrl('dashboard.html');
    return;
  } else {
    localStorage.removeItem('preptrack_is_admin');
    localStorage.removeItem('ntc_is_admin');
    localStorage.removeItem('preptrack_is_lecturer');
    localStorage.removeItem('preptrack_lecturer_courses');
    localStorage.removeItem('preptrack_admin_email');
    localStorage.removeItem('ntc_admin_email');
    localStorage.removeItem('preptrack_admin_permissions');
    localStorage.removeItem('ntc_admin_permissions');
  }

  window.location.href = getAppPageUrl('dashboard.html');
}

// --- Database Functions --- //

/**
 * Create user profile after signup
 */
async function createProfile(userId, fullName, phone, email) {
  try {
    // Check if profiles table exists by doing a silent select
    const { error: checkError } = await supabaseClient
      .from('profiles')
      .select('id')
      .eq('id', userId)
      .single();
      
    // We ignore errors here as table might not exist yet, 
    // but we'll try to insert anyway
    const { error } = await supabaseClient
      .from('profiles')
      .upsert({
        id: userId,
        full_name: fullName,
        phone: phone,
        email: email,
        updated_at: new Date().toISOString(),
      });
      
    if (error) {
      console.warn('Could not save profile to DB (table might not exist yet). Will save locally.', error);
      // Fallback for demo purposes if DB not setup
      localStorage.setItem(`user_${userId}_profile`, JSON.stringify({ fullName, phone, email }));
    }
  } catch (err) {
    console.warn('Profile creation failed', err);
  }
}

/**
 * Get user profile data
 */
async function getProfile(userId) {
  try {
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();
      
    if (error) throw error;
    if (!data) throw new Error('Profile not found');
    
    // Fill any detail the database has no value for from the on-device copy.
    // That copy is only used until database/profile_details_migration.sql has been run.
    const localData = JSON.parse(localStorage.getItem(`user_${userId}_profile`) || '{}');
    Object.keys(localData).forEach(k => { if (!data[k] && localData[k]) data[k] = localData[k]; });
    
    return data;
  } catch (error) {
    // Fallback if DB not setup
    const localData = localStorage.getItem(`user_${userId}_profile`);
    if (localData) return JSON.parse(localData);
    return null;
  }
}

/**
 * Update a user's profile in the database.
 */
async function updateProfile(userId, fields) {
  try {
    // Details added to the profile page. If the database does not have these columns yet,
    // they are kept on this device instead of failing the whole save.
    const DETAIL_KEYS = ['dob', 'school', 'phone', 'index_number', 'title', 'surname', 'other_names',
      'gender', 'marital_status', 'country', 'address', 'region'];

    let { error } = await supabaseClient.from('profiles').upsert({ id: userId, ...fields });

    if (error && /column|schema cache|PGRST204/i.test(`${error.code || ''} ${error.message || ''}`)) {
      const core = { ...fields };
      DETAIL_KEYS.forEach(k => delete core[k]);
      ({ error } = await supabaseClient.from('profiles').upsert({ id: userId, ...core }));
      if (!error) console.warn('Profile details saved on this device only. Run database/profile_details_migration.sql in Supabase.');
    }
    if (error) throw error;

    // Keep a copy on this device as well.
    const localData = JSON.parse(localStorage.getItem(`user_${userId}_profile`) || '{}');
    DETAIL_KEYS.forEach(k => { if (fields[k] !== undefined) localData[k] = fields[k]; });
    localStorage.setItem(`user_${userId}_profile`, JSON.stringify(localData));

    return { error: null };
  } catch (error) {
    console.error('Profile update failed:', error);
    return { error };
  }
}

/**
 * Check if a student has already submitted a specific scheduled exam.
 * Returns true if a duplicate submission exists.
 */
async function checkDuplicateSubmission(userId, scheduledExamId) {
  try {
    if (!supabaseClient) return false;
    const { data, error } = await supabaseClient
      .from('student_exam_submissions')
      .select('id')
      .eq('user_id', userId)
      .eq('scheduled_exam_id', scheduledExamId)
      .maybeSingle();
    if (error) throw error;
    return !!data; // true = duplicate exists
  } catch (error) {
    console.warn('Could not check duplicate submission:', error);
    return false; // fail open — allow exam to proceed
  }
}

/**
 * Record that a student has submitted a scheduled exam.
 * Uses UPSERT with the unique constraint so it is idempotent.
 */
async function recordSubmission(userId, scheduledExamId) {
  try {
    if (!supabaseClient) return;
    const { error } = await supabaseClient
      .from('student_exam_submissions')
      .upsert({ user_id: userId, scheduled_exam_id: scheduledExamId }, { onConflict: 'user_id,scheduled_exam_id' });
    if (error) throw error;
  } catch (error) {
    console.warn('Could not record submission:', error);
  }
}

/**
 * Save exam result
 */
async function saveExamResult(userId, examData) {
  try {
    const { error } = await supabaseClient
      .from('exam_results')
      .insert({
        user_id: userId,
        scheduled_exam_id: examData.isScheduled ? (examData.scheduledExamId || examData.id) : null,
        title: examData.title || examData.subject,
        subject: examData.subject,
        score: examData.score,
        total: examData.total,
        percentage: examData.percentage,
        time_used: String(examData.timeUsed),
        created_at: new Date().toISOString()
      });
      
    if (error) throw error;
    return true;
  } catch (error) {
    console.warn('Could not save exam to DB. Saving locally.', error);
    // Fallback local storage
    const results = JSON.parse(localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results') || '[]');
    results.push({ ...examData, userId, date: new Date().toISOString() });
    localStorage.setItem('ntc_exam_results', JSON.stringify(results)); localStorage.setItem('preptrack_exam_results', JSON.stringify(results));
    return true;
  }
}

/**
 * Get user's exam history from Supabase.
 * Falls back to localStorage if DB is unavailable.
 */
async function getExamHistory(userId) {
  let dbResults = [];
  try {
    if (supabaseClient) {
      const { data, error } = await supabaseClient
        .from('exam_results')
        .select('id, title, subject, score, total, percentage, time_used, scheduled_exam_id, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
        
      if (!error) {
        dbResults = (data || []).map(r => ({
          id: r.id,
          title: r.title || r.subject,
          subject: r.subject,
          score: r.score,
          total: r.total,
          percentage: r.percentage,
          timeUsed: r.time_used,
          scheduledExamId: r.scheduled_exam_id,
          date: r.created_at
        }));
      }
    }
  } catch (error) {
    console.warn('DB fetch error for exam history:', error);
  }
  
  // Always check local storage as well for offline/unsynced exams
  const localRaw = JSON.parse(localStorage.getItem('preptrack_exam_results') || localStorage.getItem('ntc_exam_results') || '[]');
  const localResults = localRaw.filter(r => !userId || r.userId === userId);
  
  // Merge avoiding duplicates
  const allResults = [...dbResults];
  localResults.forEach(localItem => {
    const exists = allResults.some(dbItem => {
      // If they share an ID and it's not null, it's a match
      if (dbItem.id && localItem.id && dbItem.id === localItem.id) return true;
      // Or if their dates match exactly
      return new Date(dbItem.date).getTime() === new Date(localItem.date).getTime();
    });
    if (!exists) {
      allResults.push(localItem);
    }
  });
  
  return allResults.sort((a, b) => new Date(b.date) - new Date(a.date));
}

// --- Subject Functions --- //

// --- Subject & Course Persistent Storage --- //

const DEFAULT_SYSTEM_SUBJECTS = [
  { id: "415718a9-73a2-4b8d-b149-af72ae9f801b", name: "English language" },
  { id: "70ff49de-ee1a-404e-8026-93e57099dd6c", name: "Mathematics" },
  { id: "23a159a7-a2a4-484f-b07a-2fd60f43b997", name: "French" },
  { id: "3f259e90-19c4-4514-827d-0190346bcf08", name: "History" },
  { id: "b42dea7f-ae1c-44fc-99b8-cd6e62b705be", name: "Geography" },
  { id: "62eaf060-fe0d-4c13-90f2-d78f23c0f3ca", name: "General Professional Knowledge (GPK)" },
  { id: "f82c949f-e918-4685-81c5-8fdffee1998c", name: "Grade-Level Specialism Pedagogy" },
  { id: "25bf9c78-de15-477b-9cfc-f204605406a8", name: "Subject Content Knowledge" },
  { id: "68848472-e20d-4db5-97ce-14aba703af78", name: "Social studies" },
  { id: "51b3c836-7c2e-4c7f-8928-b7bbcfe4e86a", name: "Integrated Science" },
  { id: "93e2b273-ade6-4f4f-ae78-77e2b72c76c3", name: "Physics" },
  { id: "1fbeb6b5-b745-4599-9a58-4ea38e7668d7", name: "Biology" },
  { id: "f624d93f-f6d3-46fd-8dea-49317beb87a0", name: "Chemistry" },
  { id: "495a3ad0-26de-42b6-bca9-718c23d61b63", name: "RME" },
  { id: "d9eedb28-edc7-4d4d-8191-b951cb86f337", name: "BDT" },
  { id: "d178ae07-79f0-4060-9d87-61ce8a87b743", name: "ICT" }
];

function getDeletedCourseKeys() {
  try {
    const list = JSON.parse(localStorage.getItem('preptrack_deleted_courses') || '[]');
    return new Set(list.map(k => String(k).trim().toLowerCase()));
  } catch (e) {
    return new Set();
  }
}

function addDeletedCourseKey(id, name) {
  try {
    const list = JSON.parse(localStorage.getItem('preptrack_deleted_courses') || '[]');
    const set = new Set(list.map(k => String(k).trim().toLowerCase()));
    if (id) set.add(String(id).trim().toLowerCase());
    if (name) set.add(String(name).trim().toLowerCase());
    localStorage.setItem('preptrack_deleted_courses', JSON.stringify(Array.from(set)));
  } catch (e) {}
}

function removeDeletedCourseKey(name, id) {
  try {
    const list = JSON.parse(localStorage.getItem('preptrack_deleted_courses') || '[]');
    const targetName = (name || '').trim().toLowerCase();
    const targetId = (id || '').toString().trim().toLowerCase();
    const filtered = list.filter(k => {
      const lower = String(k).trim().toLowerCase();
      return lower !== targetName && lower !== targetId;
    });
    localStorage.setItem('preptrack_deleted_courses', JSON.stringify(filtered));
  } catch (e) {}
}

/**
 * Fetch all subjects - guaranteed permanent with deleted course tombstones
 */
async function getSubjects() {
  const deletedKeys = getDeletedCourseKeys();
  let subjects = [];
  let fetchedFromDb = false;

  try {
    if (supabaseClient) {
      const { data, error } = await supabaseClient
        .from('subjects')
        .select('*')
        .order('name', { ascending: true });
        
      if (!error && Array.isArray(data) && data.length > 0) {
        subjects = data;
        fetchedFromDb = true;
      }
    }
  } catch (error) {
    console.warn('Could not fetch subjects from DB:', error);
  }

  // If DB returned nothing or is offline, load from master persistent list
  if (!fetchedFromDb || subjects.length === 0) {
    try {
      const master = JSON.parse(localStorage.getItem('preptrack_master_courses') || 'null');
      if (Array.isArray(master) && master.length > 0) {
        subjects = master;
      } else {
        subjects = DEFAULT_SYSTEM_SUBJECTS.filter(s => !deletedKeys.has(s.name.trim().toLowerCase()) && !deletedKeys.has(s.id.trim().toLowerCase()));
      }
    } catch (e) {
      subjects = DEFAULT_SYSTEM_SUBJECTS.filter(s => !deletedKeys.has(s.name.trim().toLowerCase()) && !deletedKeys.has(s.id.trim().toLowerCase()));
    }
  }

  // Merge locally created courses from preptrack_subjects
  try {
    const localCourses = JSON.parse(localStorage.getItem('preptrack_subjects') || '[]');
    localCourses.forEach(lc => {
      if (lc && lc.name && !subjects.some(s => s.name.trim().toLowerCase() === lc.name.trim().toLowerCase())) {
        subjects.push(lc);
      }
    });
  } catch (e) {}

  // CRITICAL: Filter out any course that has been deleted so it NEVER returns after restart
  subjects = subjects.filter(s => {
    if (!s || !s.name) return false;
    const nameKey = s.name.trim().toLowerCase();
    const idKey = (s.id || '').toString().trim().toLowerCase();
    return !deletedKeys.has(nameKey) && !deletedKeys.has(idKey);
  });

  // Persist the clean master list so additions and deletions survive restarts!
  try {
    localStorage.setItem('preptrack_master_courses', JSON.stringify(subjects));
    localStorage.setItem('preptrack_subjects_cache', JSON.stringify(subjects));
  } catch (e) {}

  return subjects;
}

/**
 * Add a new subject - permanently stored in Supabase and local master list
 */
async function addSubject(name) {
  const cleanName = (name || '').trim();
  if (!cleanName) return { data: null, error: new Error('Subject name cannot be empty') };

  // Re-allow if previously deleted
  removeDeletedCourseKey(cleanName);

  let newSubject = null;
  let dbError = null;

  try {
    if (supabaseClient) {
      const { data, error } = await supabaseClient
        .from('subjects')
        .insert([{ name: cleanName }])
        .select()
        .single();
        
      if (!error && data) {
        newSubject = data;
      } else {
        dbError = error;
      }
    }
  } catch (error) {
    dbError = error;
    console.warn('Supabase addSubject error:', error);
  }

  if (!newSubject) {
    // Generate persistent UUID or timestamped ID for fallback
    newSubject = {
      id: 'course-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      name: cleanName
    };
  }

  // Permanently save to master course lists
  try {
    let local = JSON.parse(localStorage.getItem('preptrack_subjects') || '[]');
    if (!local.some(c => c.name.toLowerCase() === cleanName.toLowerCase())) {
      local.push(newSubject);
      localStorage.setItem('preptrack_subjects', JSON.stringify(local));
    }

    let master = JSON.parse(localStorage.getItem('preptrack_master_courses') || '[]');
    if (!master.some(c => c.name.toLowerCase() === cleanName.toLowerCase())) {
      master.push(newSubject);
      localStorage.setItem('preptrack_master_courses', JSON.stringify(master));
    }
  } catch (e) {}

  return { data: newSubject, error: null };
}

/**
 * Update an existing subject
 */
async function updateSubject(id, name) {
  const cleanName = (name || '').trim();
  try {
    if (supabaseClient && id && !String(id).startsWith('course-')) {
      await supabaseClient
        .from('subjects')
        .update({ name: cleanName })
        .eq('id', id);
    }
  } catch (error) {
    console.warn('Failed to update subject in DB:', error);
  }

  // Update local stores
  try {
    let local = JSON.parse(localStorage.getItem('preptrack_subjects') || '[]');
    local = local.map(c => c.id === id ? { ...c, name: cleanName } : c);
    localStorage.setItem('preptrack_subjects', JSON.stringify(local));

    let master = JSON.parse(localStorage.getItem('preptrack_master_courses') || '[]');
    master = master.map(c => c.id === id ? { ...c, name: cleanName } : c);
    localStorage.setItem('preptrack_master_courses', JSON.stringify(master));
  } catch (e) {}

  return { data: { id, name: cleanName }, error: null };
}

/**
 * Delete a subject permanently - will NEVER return after restart
 */
async function deleteSubject(id, name) {
  const courseId = id ? String(id).trim() : '';
  const courseName = name ? String(name).trim() : '';

  // 1. Mark permanently deleted in tombstone list so it NEVER returns from Supabase or fallback
  addDeletedCourseKey(courseId, courseName);

  // 2. Remove permanently from local storage stores
  try {
    const scrub = (key) => {
      try {
        let items = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(items)) {
          items = items.filter(c => {
            if (!c) return false;
            if (typeof c === 'string') {
              const str = c.trim().toLowerCase();
              return str !== courseName.toLowerCase() && str !== courseId.toLowerCase();
            }
            const matchId = courseId && String(c.id || '').trim().toLowerCase() === courseId.toLowerCase();
            const matchName = courseName && String(c.name || '').trim().toLowerCase() === courseName.toLowerCase();
            return !matchId && !matchName;
          });
          localStorage.setItem(key, JSON.stringify(items));
        }
      } catch (e) {}
    };

    scrub('preptrack_subjects');
    scrub('preptrack_master_courses');
    scrub('preptrack_subjects_cache');
    scrub('preptrack_selected_courses');
  } catch (e) {}

  // 3. Attempt database deletion in Supabase
  try {
    if (supabaseClient) {
      // First clean up preferences that might have a foreign key reference
      if (courseId) {
        try {
          await supabaseClient
            .from('student_course_preferences')
            .delete()
            .eq('subject_id', courseId);
        } catch (pe) {}
      }

      // Delete by ID
      if (courseId && !courseId.startsWith('course-')) {
        await supabaseClient
          .from('subjects')
          .delete()
          .eq('id', courseId);
      }

      // Also delete by name in case of name match
      if (courseName) {
        await supabaseClient
          .from('subjects')
          .delete()
          .eq('name', courseName);

        await supabaseClient
          .from('subjects')
          .delete()
          .ilike('name', courseName);
      }
    }
  } catch (error) {
    console.warn('Supabase DB delete failed (tombstone will ensure it stays deleted):', error);
  }

  return { error: null };
}

// --- Scheduled Exams Functions --- //

// --- Admin Functions --- //

/**
 * Get all student profiles (scoped by RLS: super admin sees all, lecturer sees assigned courses)
 */
async function getAllStudents() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('*')
      .neq('email', 'atoopase@gmail.com')
      .or('role.is.null,role.eq.student')
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch students:', error);
    return { data: null, error };
  }
}

/**
 * Get all exam results (admin only)
 */
async function getAllExamResults() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('exam_results')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch all exam results:', error);
    return { data: null, error };
  }
}

/**
 * Delete a student's profile (removes all their app data)
 */
async function deleteStudentProfile(userId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    // Delete exam results first (FK may not cascade)
    await supabaseClient.from('exam_results').delete().eq('user_id', userId);
    // Delete profile
    const { error } = await supabaseClient.from('profiles').delete().eq('id', userId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to delete student:', error);
    return { error };
  }
}

/**
 * Block a student until a given ISO date string.
 * Sets the blocked_until column on the profiles table.
 */
async function blockStudent(userId, blockedUntil) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('profiles')
      .update({ blocked_until: blockedUntil })
      .eq('id', userId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to block student:', error);
    return { error };
  }
}

/**
 * Unblock a student by clearing the blocked_until column.
 */
async function unblockStudent(userId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('profiles')
      .update({ blocked_until: null })
      .eq('id', userId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to unblock student:', error);
    return { error };
  }
}

// --- Scheduled Exams Functions --- //

/**
 * Fetch all scheduled exams
 */
async function getScheduledExams() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('scheduled_exams')
      .select('*')
      .order('start_time', { ascending: true });
      
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Failed to fetch scheduled exams:', error);
    return [];
  }
}

/**
 * Create a scheduled exam
 */
async function createScheduledExam(examData) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('scheduled_exams')
      .insert([examData])
      .select()
      .single();
      
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to create scheduled exam:', error);
    return { data: null, error };
  }
}

/**
 * Update a scheduled exam
 */
async function updateScheduledExam(id, examData) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('scheduled_exams')
      .update(examData)
      .eq('id', id)
      .select()
      .single();
      
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to update scheduled exam:', error);
    return { data: null, error };
  }
}

/**
 * Delete a scheduled exam
 */
async function deleteScheduledExam(id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('scheduled_exams')
      .delete()
      .eq('id', id);
      
    if (error) throw error;
    return { error: null };
  } catch (error) {
    console.error('Failed to delete scheduled exam:', error);
    return { error };
  }
}

/**
 * Get rankings for a specific scheduled exam (uses safe RPC if available, else direct join)
 */
async function getExamRankings(scheduled_exam_id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    try {
      const { data: rpcData, error: rpcErr } = await supabaseClient.rpc('get_exam_rankings_safe', {
        p_scheduled_exam_id: scheduled_exam_id
      });
      if (!rpcErr && Array.isArray(rpcData)) {
        return rpcData.map(r => ({
          id: r.id,
          user_id: r.user_id,
          percentage: r.percentage,
          profiles: { full_name: r.full_name }
        }));
      }
    } catch (rpcCatch) {}

    const { data, error } = await supabaseClient
      .from('exam_results')
      .select('id, user_id, percentage, profiles(full_name)')
      .eq('scheduled_exam_id', scheduled_exam_id)
      .order('percentage', { ascending: false });
      
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Failed to fetch exam rankings:', error);
    return [];
  }
}

/**
 * Get public display names safely (for lesson comments) without exposing emails/profiles
 */
async function getPublicDisplayNames(userIds = null) {
  try {
    if (!supabaseClient) return [];
    try {
      const { data: rpcData, error: rpcErr } = await supabaseClient.rpc('get_display_names_for_ids', {
        p_user_ids: Array.isArray(userIds) && userIds.length ? userIds : null
      });
      if (!rpcErr && Array.isArray(rpcData)) return rpcData;
    } catch (rpcCatch) {}

    const { data } = await supabaseClient.from('profiles').select('id, full_name');
    return data || [];
  } catch (e) {
    return [];
  }
}

// Export functions for global use
window.supaAuth = {
  signUp,
  signIn,
  signOut,
  getCurrentUser,
  getUserAccessContext,
  signInWithGoogle,
  checkAdminAndRedirect,
  getAppPageUrl
};

// --- Lesson CRUD & File Upload --- //

let _lessonsExtendedColsSupported = null;
let _pqExtendedColsSupported = null;

function isMissingColumnError(error) {
  if (!error) return false;
  const msg = String(error.message || error.details || error.hint || '').toLowerCase();
  const code = String(error.code || '');
  return code === '42703' || code === 'PGRST204' ||
    (msg.includes('column') && (msg.includes('does not exist') || msg.includes('could not find')));
}

function extractStoragePath(storagePathOrUrl) {
  if (!storagePathOrUrl) return null;
  const str = String(storagePathOrUrl).trim();
  const marker = '/storage/v1/object/public/lesson-materials/';
  const idx = str.indexOf(marker);
  if (idx !== -1) {
    return decodeURIComponent(str.slice(idx + marker.length).split('?')[0]);
  }
  if (!/^https?:\/\//i.test(str)) {
    return str;
  }
  return null;
}

/**
 * Delete a file from the lesson-materials storage bucket
 */
async function deleteStorageFile(storagePathOrUrl) {
  try {
    if (!supabaseClient) return { error: null };
    const path = extractStoragePath(storagePathOrUrl);
    if (!path) return { error: null };
    const { error } = await supabaseClient.storage
      .from('lesson-materials')
      .remove([path]);
    if (error) console.warn('Storage cleanup warning:', error.message || error);
    return { error: error || null };
  } catch (error) {
    console.warn('Storage cleanup error:', error);
    return { error };
  }
}

/**
 * Upload a lesson/resource file to Supabase Storage with real progress tracking.
 */
async function uploadLessonFile(file, subject, onProgress) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const folder = (subject || 'General').replace(/[^a-zA-Z0-9/_-]/g, '_');
    const filePath = `${folder}/${Date.now()}_${safeName}`;
    const contentType = file.type || (safeName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

    let uploaded = false;
    if (typeof XMLHttpRequest !== 'undefined' && typeof onProgress === 'function') {
      try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session && session.access_token) {
          const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
          const uploadUrl = `${SUPABASE_URL}/storage/v1/object/lesson-materials/${encodedPath}`;
          await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', uploadUrl, true);
            xhr.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
            xhr.setRequestHeader('apikey', SUPABASE_KEY);
            xhr.setRequestHeader('x-upsert', 'false');
            xhr.setRequestHeader('Content-Type', contentType);
            xhr.upload.onprogress = (evt) => {
              if (evt.lengthComputable && evt.total > 0) {
                const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
                onProgress(pct);
              }
            };
            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) {
                onProgress(100);
                resolve();
              } else {
                let errMsg = `Upload failed (${xhr.status})`;
                try {
                  const body = JSON.parse(xhr.responseText);
                  errMsg = body.message || body.error || errMsg;
                } catch (e) {}
                reject(new Error(errMsg));
              }
            };
            xhr.onerror = () => reject(new Error('Network error while uploading file.'));
            xhr.send(file);
          });
          uploaded = true;
        }
      } catch (xhrErr) {
        // If XHR failed due to auth/storage rejection, rethrow; only fallback if session missing
        throw xhrErr;
      }
    }

    if (!uploaded) {
      const { error } = await supabaseClient.storage
        .from('lesson-materials')
        .upload(filePath, file, { contentType, upsert: false });
      if (error) throw error;
      if (typeof onProgress === 'function') onProgress(100);
    }

    const { data: { publicUrl } } = supabaseClient.storage
      .from('lesson-materials')
      .getPublicUrl(filePath);

    return { url: publicUrl, path: filePath, error: null };
  } catch (error) {
    console.error('Upload failed:', error);
    return { url: null, path: null, error };
  }
}

/**
 * Upload an avatar image to Supabase Storage
 */
async function uploadAvatar(userId, file) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const ext = file.name.split('.').pop();
    const filePath = `avatars/${userId}_${Date.now()}.${ext}`;

    const { data, error } = await supabaseClient.storage
      .from('lesson-materials')
      .upload(filePath, file, { contentType: file.type, upsert: true });

    if (error) throw error;

    const { data: { publicUrl } } = supabaseClient.storage
      .from('lesson-materials')
      .getPublicUrl(filePath);

    return { url: publicUrl, error: null };
  } catch (error) {
    console.error('Avatar upload failed:', error);
    return { url: null, error };
  }
}

function buildResourceMetaObject(input) {
  return {
    category: input.category,
    source_type: input.source_type,
    storage_path: input.storage_path,
    drive_url: input.drive_url,
    embed_url: input.embed_url,
    drive_doc_type: input.drive_doc_type,
    file_name: input.file_name,
    file_size: input.file_size,
    mime_type: input.mime_type,
    status: input.status
  };
}

function normalizeResourceHelper(row, defaults = {}) {
  if (window.PrepTrackDocs && window.PrepTrackDocs.normalizeResourceRow) {
    return window.PrepTrackDocs.normalizeResourceRow(row, defaults);
  }
  return {
    ...row,
    subject: row.subject || row.topic,
    title: row.title || row.subtopic,
    media_type: row.media_type || row.type,
    category: row.category || defaults.category || 'Lesson Materials',
    status: row.status || 'published'
  };
}

/**
 * Create a lesson record in the database
 */
async function createLesson(input) {
  const {
    subject, title, description, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status
  } = input;
  const dbType = ['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text';
  const bodyContent = content !== undefined && content !== null ? content : (description || '');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    if (_lessonsExtendedColsSupported !== false) {
      const payload = {
        topic: subject,
        subtopic: title,
        type: dbType,
        media_url: media_url || drive_url || null,
        content: bodyContent,
        category: category || 'Lesson Materials',
        source_type: source_type || (dbType === 'pdf' ? 'pdf_upload' : (media_url ? 'link' : 'text')),
        storage_path: storage_path || null,
        drive_url: drive_url || null,
        embed_url: embed_url || null,
        drive_doc_type: drive_doc_type || null,
        file_name: file_name || null,
        file_size: file_size || null,
        mime_type: mime_type || null,
        status: status === 'draft' ? 'draft' : 'published'
      };
      const { data, error } = await supabaseClient
        .from('lessons')
        .insert([payload])
        .select()
        .single();
      if (!error) {
        _lessonsExtendedColsSupported = true;
        return { data: normalizeResourceHelper(data), error: null };
      }
      if (!isMissingColumnError(error)) throw error;
      _lessonsExtendedColsSupported = false;
    }

    // Fallback for unmigrated schema: encode extended metadata in content header
    const encodedContent = window.PrepTrackDocs
      ? window.PrepTrackDocs.encodeMetaHeader(buildResourceMetaObject({
        category: category || 'Lesson Materials',
        source_type,
        storage_path,
        drive_url,
        embed_url,
        drive_doc_type,
        file_name,
        file_size,
        mime_type,
        status: status === 'draft' ? 'draft' : 'published'
      }), bodyContent)
      : bodyContent;

    const { data, error } = await supabaseClient
      .from('lessons')
      .insert([{ topic: subject, subtopic: title, type: dbType, media_url: media_url || drive_url || null, content: encodedContent }])
      .select()
      .single();
    if (error) throw error;
    return { data: normalizeResourceHelper(data), error: null };
  } catch (error) {
    console.error('Failed to create lesson:', error);
    return { data: null, error };
  }
}

/**
 * Update an existing lesson record in the database
 */
async function updateLesson(id, input) {
  const {
    subject, title, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status, old_storage_path
  } = input;
  const dbType = media_type === undefined
    ? undefined
    : (['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    let resultData = null;
    if (_lessonsExtendedColsSupported !== false) {
      const payload = {};
      if (subject !== undefined) payload.topic = subject;
      if (title !== undefined) payload.subtopic = title;
      if (dbType !== undefined) payload.type = dbType;
      if (media_url !== undefined) payload.media_url = media_url;
      if (content !== undefined) payload.content = content;
      if (category !== undefined) payload.category = category;
      if (source_type !== undefined) payload.source_type = source_type;
      if (storage_path !== undefined) payload.storage_path = storage_path;
      if (drive_url !== undefined) payload.drive_url = drive_url;
      if (embed_url !== undefined) payload.embed_url = embed_url;
      if (drive_doc_type !== undefined) payload.drive_doc_type = drive_doc_type;
      if (file_name !== undefined) payload.file_name = file_name;
      if (file_size !== undefined) payload.file_size = file_size;
      if (mime_type !== undefined) payload.mime_type = mime_type;
      if (status !== undefined) payload.status = status;
      payload.updated_at = new Date().toISOString();

      const { data, error } = await supabaseClient
        .from('lessons')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (!error) {
        _lessonsExtendedColsSupported = true;
        resultData = normalizeResourceHelper(data);
      } else if (!isMissingColumnError(error)) {
        throw error;
      } else {
        _lessonsExtendedColsSupported = false;
      }
    }

    if (!resultData) {
      const payload = {};
      if (subject !== undefined) payload.topic = subject;
      if (title !== undefined) payload.subtopic = title;
      if (dbType !== undefined) payload.type = dbType;
      if (media_url !== undefined) payload.media_url = media_url;

      const hasMetaUpdate = [category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status].some(v => v !== undefined);
      if (content !== undefined || hasMetaUpdate) {
        let existingMeta = {};
        let existingBody = '';
        const { data: existing } = await supabaseClient.from('lessons').select('content').eq('id', id).maybeSingle();
        if (existing && window.PrepTrackDocs) {
          const decoded = window.PrepTrackDocs.decodeMetaHeader(existing.content);
          existingMeta = decoded.meta || {};
          existingBody = decoded.body || '';
        }
        const mergedMeta = {
          ...existingMeta,
          ...buildResourceMetaObject({ category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status })
        };
        Object.keys(mergedMeta).forEach(k => {
          if (input[k] === null) delete mergedMeta[k];
        });
        const nextBody = content !== undefined ? content : existingBody;
        payload.content = window.PrepTrackDocs
          ? window.PrepTrackDocs.encodeMetaHeader(mergedMeta, nextBody)
          : nextBody;
      }

      const { data, error } = await supabaseClient
        .from('lessons')
        .update(payload)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      resultData = normalizeResourceHelper(data);
    }

    if (old_storage_path && old_storage_path !== storage_path) {
      await deleteStorageFile(old_storage_path);
    }
    return { data: resultData, error: null };
  } catch (error) {
    console.error('Failed to update lesson:', error);
    return { data: null, error };
  }
}

/**
 * Fetch all lessons (published only by default; pass { includeDrafts: true } for admin)
 */
async function getLessons(options = {}) {
  const includeDrafts = !!(options && options.includeDrafts);
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let data = null;
    if (_lessonsExtendedColsSupported !== false) {
      const res = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status, created_at, updated_at')
        .order('created_at', { ascending: false });
      if (!res.error) {
        _lessonsExtendedColsSupported = true;
        data = res.data;
      } else if (isMissingColumnError(res.error)) {
        _lessonsExtendedColsSupported = false;
      } else {
        throw res.error;
      }
    }

    if (data === null) {
      const res = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, created_at')
        .order('created_at', { ascending: false });
      if (res.error) throw res.error;
      data = res.data;
    }

    const normalized = (data || [])
      .filter(l => !isPastQuestionFallbackRow(l))
      .map(l => normalizeResourceHelper(l, { category: 'Lesson Materials' }))
      .filter(l => includeDrafts || l.status !== 'draft');
    return { data: normalized, error: null };
  } catch (error) {
    console.error('Failed to fetch lessons:', error);
    return { data: null, error };
  }
}

/**
 * Delete a lesson by ID (and clean up uploaded Storage file if applicable)
 */
async function deleteLesson(id, storageHintOrUrl) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient.from('lessons').delete().eq('id', id);
    if (error) throw error;
    if (storageHintOrUrl) {
      await deleteStorageFile(storageHintOrUrl);
    }
    return { error: null };
  } catch (error) {
    console.error('Failed to delete lesson:', error);
    return { error };
  }
}

// --- Social Features (Likes & Comments for Lessons) --- //

/**
 * Toggle a like for a lesson
 */
async function toggleLessonLike(lessonId, userId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    
    // Check if already liked
    const { data: existing, error: selectError } = await supabaseClient
      .from('lesson_likes')
      .select('id')
      .eq('lesson_id', lessonId)
      .eq('user_id', userId)
      .maybeSingle();
      
    if (selectError) throw selectError;
    
    if (existing) {
      // Unlike
      const { error: deleteError } = await supabaseClient
        .from('lesson_likes')
        .delete()
        .eq('id', existing.id);
      if (deleteError) throw deleteError;
      return { action: 'unliked', error: null };
    } else {
      // Like
      const { error: insertError } = await supabaseClient
        .from('lesson_likes')
        .insert({ lesson_id: lessonId, user_id: userId });
      if (insertError) throw insertError;
      return { action: 'liked', error: null };
    }
  } catch (error) {
    console.error('Failed to toggle like:', error);
    return { error };
  }
}

/**
 * Fetch all likes for a specific lesson
 */
async function getLessonLikes(lessonId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lesson_likes')
      .select('user_id')
      .eq('lesson_id', lessonId);
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch likes:', error);
    return { data: [], error };
  }
}

/**
 * Fetch all likes for all lessons (for bulk loading)
 */
async function getAllLessonLikes() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lesson_likes')
      .select('lesson_id, user_id');
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch all likes:', error);
    return { data: [], error };
  }
}

/**
 * Add a comment (or reply) to a lesson
 */
async function addLessonComment(lessonId, userId, content, parentId = null) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const payload = {
      lesson_id: lessonId,
      user_id: userId,
      content: content
    };
    if (parentId) payload.parent_id = parentId;
    
    const { data, error } = await supabaseClient
      .from('lesson_comments')
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to add comment:', error);
    return { data: null, error };
  }
}

/**
 * Fetch all comments for a specific lesson
 */
async function getLessonComments(lessonId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lesson_comments')
      .select('*')
      .eq('lesson_id', lessonId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch comments:', error);
    return { data: [], error };
  }
}

/**
 * Fetch all comments for all lessons (for bulk loading)
 */
async function getAllLessonComments() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    // We fetch user profile info directly via a join if possible, but since users are in auth.users, 
    // we fetch comments and we'll map the profile info client side or rely on existing profile map.
    const { data, error } = await supabaseClient
      .from('lesson_comments')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to fetch all comments:', error);
    return { data: [], error };
  }
}

// --- Past Questions CRUD & Social (Native table with lessons-table fallback) --- //

const PQ_META_REGEX = /^\[\[PQ(?:\|year=([^\]]*))?\]\]\r?\n?/;
let _pastQuestionsTableExists = null;

function isPastQuestionFallbackRow(row) {
  return typeof (row && row.content) === 'string' && PQ_META_REGEX.test(row.content);
}

function encodePastQuestionFallbackContent(year, content) {
  const cleanYear = (year || '').toString().trim();
  const cleanContent = content || '';
  const header = cleanYear ? `[[PQ|year=${cleanYear}]]` : '[[PQ]]';
  return cleanContent ? `${header}\n${cleanContent}` : header;
}

function decodePastQuestionFallbackRow(row) {
  const rawContent = (row && row.content) || '';
  const match = rawContent.match(PQ_META_REGEX);
  const year = match && match[1] ? match[1].trim() : '';
  const withoutPqHeader = rawContent.replace(PQ_META_REGEX, '');
  const normalized = normalizeResourceHelper(
    { ...row, content: withoutPqHeader },
    { category: 'Past Questions' }
  );
  return {
    ...normalized,
    year,
    category: normalized.category || 'Past Questions',
    _storage: 'lessons'
  };
}

function isMissingRelationError(error) {
  if (!error) return false;
  const msg = String(error.message || error.details || error.hint || '').toLowerCase();
  const code = String(error.code || '');
  return code === '42P01' || code === 'PGRST205' ||
    msg.includes('does not exist') || msg.includes('could not find the table');
}

async function uploadPastQuestionFile(file, subject, onProgress) {
  return uploadLessonFile(file, `Past_Questions/${subject || 'General'}`, onProgress);
}

async function createPastQuestion(input) {
  const {
    subject, title, year, description, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status
  } = input;
  const dbType = ['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text';
  const bodyContent = content !== undefined && content !== null ? content : (description || '');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    if (_pastQuestionsTableExists !== false) {
      if (_pqExtendedColsSupported !== false) {
        const extPayload = {
          subject,
          title,
          year: (year || '').trim() || null,
          type: dbType,
          media_url: media_url || drive_url || null,
          content: bodyContent,
          category: category || 'Past Questions',
          source_type: source_type || (dbType === 'pdf' ? 'pdf_upload' : (media_url ? 'link' : 'text')),
          storage_path: storage_path || null,
          drive_url: drive_url || null,
          embed_url: embed_url || null,
          drive_doc_type: drive_doc_type || null,
          file_name: file_name || null,
          file_size: file_size || null,
          mime_type: mime_type || null,
          status: status === 'draft' ? 'draft' : 'published'
        };
        const { data, error } = await supabaseClient
          .from('past_questions')
          .insert([extPayload])
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          _pqExtendedColsSupported = true;
          return { data: { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' }, error: null };
        }
        if (isMissingRelationError(error)) {
          _pastQuestionsTableExists = false;
        } else if (isMissingColumnError(error)) {
          _pqExtendedColsSupported = false;
        } else {
          throw error;
        }
      }

      if (_pastQuestionsTableExists !== false) {
        const encodedBody = window.PrepTrackDocs
          ? window.PrepTrackDocs.encodeMetaHeader(buildResourceMetaObject({
            category: category || 'Past Questions',
            source_type,
            storage_path,
            drive_url,
            embed_url,
            drive_doc_type,
            file_name,
            file_size,
            mime_type,
            status: status === 'draft' ? 'draft' : 'published'
          }), bodyContent)
          : bodyContent;
        const { data, error } = await supabaseClient
          .from('past_questions')
          .insert([{ subject, title, year: (year || '').trim() || null, type: dbType, media_url: media_url || drive_url || null, content: encodedBody }])
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          return { data: { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' }, error: null };
        }
        if (!isMissingRelationError(error)) throw error;
        _pastQuestionsTableExists = false;
      }
    }

    const metaWrapped = window.PrepTrackDocs
      ? window.PrepTrackDocs.encodeMetaHeader(buildResourceMetaObject({
        category: category || 'Past Questions',
        source_type,
        storage_path,
        drive_url,
        embed_url,
        drive_doc_type,
        file_name,
        file_size,
        mime_type,
        status: status === 'draft' ? 'draft' : 'published'
      }), bodyContent)
      : bodyContent;
    const fallbackContent = encodePastQuestionFallbackContent(year, metaWrapped);
    const { data, error } = await supabaseClient
      .from('lessons')
      .insert([{ topic: subject, subtopic: title, type: dbType, media_url: media_url || drive_url || null, content: fallbackContent }])
      .select()
      .single();
    if (error) throw error;
    return { data: decodePastQuestionFallbackRow(data), error: null };
  } catch (error) {
    console.error('Failed to create past question:', error);
    return { data: null, error };
  }
}

async function updatePastQuestion(id, input, storageHint) {
  const {
    subject, title, year, media_url, media_type, content,
    category, source_type, storage_path, drive_url, embed_url,
    drive_doc_type, file_name, file_size, mime_type, status, old_storage_path
  } = input;
  const dbType = media_type === undefined
    ? undefined
    : (['video', 'pdf', 'text'].includes(media_type) ? media_type : 'text');

  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    let resultData = null;

    if (storageHint !== 'lessons' && _pastQuestionsTableExists !== false) {
      if (_pqExtendedColsSupported !== false) {
        const payload = {};
        if (subject !== undefined) payload.subject = subject;
        if (title !== undefined) payload.title = title;
        if (year !== undefined) payload.year = (year || '').trim() || null;
        if (dbType !== undefined) payload.type = dbType;
        if (media_url !== undefined) payload.media_url = media_url;
        if (content !== undefined) payload.content = content;
        if (category !== undefined) payload.category = category;
        if (source_type !== undefined) payload.source_type = source_type;
        if (storage_path !== undefined) payload.storage_path = storage_path;
        if (drive_url !== undefined) payload.drive_url = drive_url;
        if (embed_url !== undefined) payload.embed_url = embed_url;
        if (drive_doc_type !== undefined) payload.drive_doc_type = drive_doc_type;
        if (file_name !== undefined) payload.file_name = file_name;
        if (file_size !== undefined) payload.file_size = file_size;
        if (mime_type !== undefined) payload.mime_type = mime_type;
        if (status !== undefined) payload.status = status;
        payload.updated_at = new Date().toISOString();

        const { data, error } = await supabaseClient
          .from('past_questions')
          .update(payload)
          .eq('id', id)
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          _pqExtendedColsSupported = true;
          resultData = { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' };
        } else if (isMissingRelationError(error)) {
          _pastQuestionsTableExists = false;
        } else if (isMissingColumnError(error)) {
          _pqExtendedColsSupported = false;
        } else {
          throw error;
        }
      }

      if (!resultData && _pastQuestionsTableExists !== false) {
        const payload = {};
        if (subject !== undefined) payload.subject = subject;
        if (title !== undefined) payload.title = title;
        if (year !== undefined) payload.year = (year || '').trim() || null;
        if (dbType !== undefined) payload.type = dbType;
        if (media_url !== undefined) payload.media_url = media_url;

        const hasMetaUpdate = [category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status].some(v => v !== undefined);
        if (content !== undefined || hasMetaUpdate) {
          let existingMeta = {};
          let existingBody = '';
          const { data: existing } = await supabaseClient.from('past_questions').select('content').eq('id', id).maybeSingle();
          if (existing && window.PrepTrackDocs) {
            const decoded = window.PrepTrackDocs.decodeMetaHeader(existing.content);
            existingMeta = decoded.meta || {};
            existingBody = decoded.body || '';
          }
          const mergedMeta = {
            ...existingMeta,
            ...buildResourceMetaObject({ category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status })
          };
          Object.keys(mergedMeta).forEach(k => {
            if (input[k] === null) delete mergedMeta[k];
          });
          const nextBody = content !== undefined ? content : existingBody;
          payload.content = window.PrepTrackDocs
            ? window.PrepTrackDocs.encodeMetaHeader(mergedMeta, nextBody)
            : nextBody;
        }

        const { data, error } = await supabaseClient
          .from('past_questions')
          .update(payload)
          .eq('id', id)
          .select()
          .single();
        if (!error) {
          _pastQuestionsTableExists = true;
          resultData = { ...normalizeResourceHelper(data, { category: 'Past Questions' }), _storage: 'past_questions' };
        } else if (!isMissingRelationError(error)) {
          throw error;
        } else {
          _pastQuestionsTableExists = false;
        }
      }
    }

    if (!resultData) {
      const fallbackPayload = {};
      if (subject !== undefined) fallbackPayload.topic = subject;
      if (title !== undefined) fallbackPayload.subtopic = title;
      if (dbType !== undefined) fallbackPayload.type = dbType;
      if (media_url !== undefined) fallbackPayload.media_url = media_url;
      const hasMetaUpdate = [category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status].some(v => v !== undefined);

      if (content !== undefined || year !== undefined || hasMetaUpdate) {
        let existingYear = '';
        let existingBody = '';
        let existingMeta = {};
        const { data: existing } = await supabaseClient
          .from('lessons')
          .select('content')
          .eq('id', id)
          .maybeSingle();
        if (existing) {
          const raw = (existing.content || '').replace(PQ_META_REGEX, '');
          const pqMatch = (existing.content || '').match(PQ_META_REGEX);
          existingYear = pqMatch && pqMatch[1] ? pqMatch[1].trim() : '';
          if (window.PrepTrackDocs) {
            const dec = window.PrepTrackDocs.decodeMetaHeader(raw);
            existingMeta = dec.meta || {};
            existingBody = dec.body || '';
          } else {
            existingBody = raw;
          }
        }
        const mergedMeta = {
          ...existingMeta,
          ...buildResourceMetaObject({ category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status })
        };
        Object.keys(mergedMeta).forEach(k => {
          if (input[k] === null) delete mergedMeta[k];
        });
        const nextBody = content !== undefined ? content : existingBody;
        const metaWrapped = window.PrepTrackDocs
          ? window.PrepTrackDocs.encodeMetaHeader(mergedMeta, nextBody)
          : nextBody;
        fallbackPayload.content = encodePastQuestionFallbackContent(
          year !== undefined ? year : existingYear,
          metaWrapped
        );
      }

      const { data, error } = await supabaseClient
        .from('lessons')
        .update(fallbackPayload)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      resultData = decodePastQuestionFallbackRow(data);
    }

    if (old_storage_path && old_storage_path !== storage_path) {
      await deleteStorageFile(old_storage_path);
    }
    return { data: resultData, error: null };
  } catch (error) {
    console.error('Failed to update past question:', error);
    return { data: null, error };
  }
}

async function getPastQuestions(options = {}) {
  const includeDrafts = !!(options && options.includeDrafts);
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');

    let items = [];
    if (_pastQuestionsTableExists !== false) {
      let pqData = null;
      if (_pqExtendedColsSupported !== false) {
        const res = await supabaseClient
          .from('past_questions')
          .select('id, subject, title, year, type, media_url, content, category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status, created_at, updated_at')
          .order('created_at', { ascending: false });
        if (!res.error) {
          _pastQuestionsTableExists = true;
          _pqExtendedColsSupported = true;
          pqData = res.data;
        } else if (isMissingRelationError(res.error)) {
          _pastQuestionsTableExists = false;
        } else if (isMissingColumnError(res.error)) {
          _pqExtendedColsSupported = false;
        } else {
          throw res.error;
        }
      }

      if (pqData === null && _pastQuestionsTableExists !== false) {
        const res = await supabaseClient
          .from('past_questions')
          .select('id, subject, title, year, type, media_url, content, created_at')
          .order('created_at', { ascending: false });
        if (!res.error) {
          _pastQuestionsTableExists = true;
          pqData = res.data;
        } else if (isMissingRelationError(res.error)) {
          _pastQuestionsTableExists = false;
        } else {
          throw res.error;
        }
      }

      if (Array.isArray(pqData)) {
        items = pqData.map(row => ({
          ...normalizeResourceHelper(row, { category: 'Past Questions' }),
          _storage: 'past_questions'
        }));
      }
    }

    // Also fetch any tagged entries in lessons (fallback storage or pre-migration items)
    let lessonRows = null;
    if (_lessonsExtendedColsSupported !== false) {
      const lRes = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, category, source_type, storage_path, drive_url, embed_url, drive_doc_type, file_name, file_size, mime_type, status, created_at, updated_at')
        .ilike('content', '[[PQ%')
        .order('created_at', { ascending: false });
      if (!lRes.error) {
        lessonRows = lRes.data;
      } else if (isMissingColumnError(lRes.error)) {
        _lessonsExtendedColsSupported = false;
      }
    }
    if (lessonRows === null) {
      const lRes = await supabaseClient
        .from('lessons')
        .select('id, topic, subtopic, type, media_url, content, created_at')
        .ilike('content', '[[PQ%')
        .order('created_at', { ascending: false });
      if (!lRes.error) {
        lessonRows = lRes.data;
      } else if (_pastQuestionsTableExists === false) {
        throw lRes.error;
      }
    }

    if (Array.isArray(lessonRows)) {
      const fallbackItems = lessonRows.filter(isPastQuestionFallbackRow).map(decodePastQuestionFallbackRow);
      const seenIds = new Set(items.map(i => i.id));
      fallbackItems.forEach(fi => {
        if (!seenIds.has(fi.id)) items.push(fi);
      });
    }

    if (!includeDrafts) {
      items = items.filter(i => i.status !== 'draft');
    }

    items.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return { data: items, error: null };
  } catch (error) {
    console.error('Failed to fetch past questions:', error);
    return { data: null, error };
  }
}

async function deletePastQuestion(id, storageHint, storagePathOrUrl) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    if (storageHint !== 'lessons' && _pastQuestionsTableExists !== false) {
      const { error } = await supabaseClient.from('past_questions').delete().eq('id', id);
      if (!error) {
        if (storagePathOrUrl) await deleteStorageFile(storagePathOrUrl);
        return { error: null };
      }
      if (!isMissingRelationError(error)) throw error;
      _pastQuestionsTableExists = false;
    }
    const { error } = await supabaseClient.from('lessons').delete().eq('id', id);
    if (error) throw error;
    if (storagePathOrUrl) await deleteStorageFile(storagePathOrUrl);
    return { error: null };
  } catch (error) {
    console.error('Failed to delete past question:', error);
    return { error };
  }
}

async function togglePastQuestionLike(itemId, userId, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    return toggleLessonLike(itemId, userId);
  }
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: existing, error: selectError } = await supabaseClient
      .from('past_question_likes')
      .select('id')
      .eq('past_question_id', itemId)
      .eq('user_id', userId)
      .maybeSingle();

    if (selectError) {
      if (isMissingRelationError(selectError)) return toggleLessonLike(itemId, userId);
      throw selectError;
    }

    if (existing) {
      const { error: deleteError } = await supabaseClient
        .from('past_question_likes')
        .delete()
        .eq('id', existing.id);
      if (deleteError) throw deleteError;
      return { action: 'unliked', error: null };
    } else {
      const { error: insertError } = await supabaseClient
        .from('past_question_likes')
        .insert({ past_question_id: itemId, user_id: userId });
      if (insertError) throw insertError;
      return { action: 'liked', error: null };
    }
  } catch (error) {
    console.error('Failed to toggle past question like:', error);
    return { error };
  }
}

async function getAllPastQuestionLikes() {
  let likes = [];
  try {
    if (supabaseClient && _pastQuestionsTableExists !== false) {
      const { data, error } = await supabaseClient
        .from('past_question_likes')
        .select('past_question_id, user_id');
      if (!error && data) {
        likes = data.map(l => ({ ...l, lesson_id: l.past_question_id }));
      }
    }
  } catch (e) {}
  const lessonLikesRes = await getAllLessonLikes();
  if (lessonLikesRes && Array.isArray(lessonLikesRes.data)) {
    likes = likes.concat(lessonLikesRes.data);
  }
  return { data: likes, error: null };
}

async function addPastQuestionComment(itemId, userId, content, parentId = null, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    return addLessonComment(itemId, userId, content, parentId);
  }
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const payload = {
      past_question_id: itemId,
      user_id: userId,
      content
    };
    if (parentId) payload.parent_id = parentId;
    const { data, error } = await supabaseClient
      .from('past_question_comments')
      .insert(payload)
      .select()
      .single();
    if (error) {
      if (isMissingRelationError(error)) return addLessonComment(itemId, userId, content, parentId);
      throw error;
    }
    return { data: { ...data, lesson_id: data.past_question_id }, error: null };
  } catch (error) {
    console.error('Failed to add past question comment:', error);
    return { data: null, error };
  }
}

async function getPastQuestionComments(itemId, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    return getLessonComments(itemId);
  }
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('past_question_comments')
      .select('*')
      .eq('past_question_id', itemId)
      .order('created_at', { ascending: true });
    if (error) {
      if (isMissingRelationError(error)) return getLessonComments(itemId);
      throw error;
    }
    return { data: (data || []).map(c => ({ ...c, lesson_id: c.past_question_id })), error: null };
  } catch (error) {
    console.error('Failed to fetch past question comments:', error);
    return { data: [], error };
  }
}

async function getAllPastQuestionComments() {
  let comments = [];
  try {
    if (supabaseClient && _pastQuestionsTableExists !== false) {
      const { data, error } = await supabaseClient
        .from('past_question_comments')
        .select('*')
        .order('created_at', { ascending: true });
      if (!error && data) {
        comments = data.map(c => ({ ...c, lesson_id: c.past_question_id }));
      }
    }
  } catch (e) {}
  const lessonCommentsRes = await getAllLessonComments();
  if (lessonCommentsRes && Array.isArray(lessonCommentsRes.data)) {
    comments = comments.concat(lessonCommentsRes.data);
  }
  return { data: comments, error: null };
}

async function deletePastQuestionComment(commentId, storageHint) {
  if (storageHint === 'lessons' || _pastQuestionsTableExists === false) {
    if (!supabaseClient) return { error: new Error('Supabase not initialized') };
    return supabaseClient.from('lesson_comments').delete().eq('id', commentId);
  }
  if (!supabaseClient) return { error: new Error('Supabase not initialized') };
  const res = await supabaseClient.from('past_question_comments').delete().eq('id', commentId);
  if (res.error && isMissingRelationError(res.error)) {
    return supabaseClient.from('lesson_comments').delete().eq('id', commentId);
  }
  return res;
}

// --- Multi-Lecturer, Enrollments, Assessments & Audit Helpers --- //

/**
 * Create a new lecturer account via ephemeral Supabase client (preserves Super Admin session)
 * and register their lecturer_profiles row.
 */
async function createLecturerAccount({ email, password, fullName, staffId, phone, department, title }) {
  try {
    if (!supabaseClient || typeof supabase === 'undefined') throw new Error('Supabase not initialized');
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();
    const cleanStaffId = String(staffId || '').trim();
    if (!cleanEmail || !password || !cleanName || !cleanStaffId) {
      throw new Error('Full Name, Email, Temporary Password, and Staff ID are required.');
    }
    if (password.length < 6) {
      throw new Error('Temporary password must be at least 6 characters.');
    }

    // Check if profile with email already exists
    const { data: existingProf } = await supabaseClient
      .from('profiles')
      .select('id, email, role')
      .ilike('email', cleanEmail)
      .maybeSingle();
    if (existingProf) {
      throw new Error('A user with this email already exists. Use "Associate Existing User" instead.');
    }

    // Ephemeral client with persistSession:false so Super Admin stays signed in
    const ephemeralClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    const { data: signUpData, error: signUpErr } = await ephemeralClient.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          full_name: cleanName,
          phone: phone || null,
          staff_id: cleanStaffId
        }
      }
    });
    if (signUpErr) throw signUpErr;
    const newUser = signUpData && signUpData.user;
    if (!newUser || !newUser.id) {
      throw new Error('Account created, but no user ID returned from Supabase Auth.');
    }

    const { data: { user: currentAdmin } } = await supabaseClient.auth.getUser();

    // Ensure profiles row exists with role='lecturer'
    const { error: profErr } = await supabaseClient
      .from('profiles')
      .upsert({
        id: newUser.id,
        full_name: cleanName,
        email: cleanEmail,
        phone: phone || null,
        staff_id: cleanStaffId,
        department: department || null,
        role: 'lecturer',
        admin_permissions: [],
        updated_at: new Date().toISOString()
      });
    if (profErr) throw profErr;

    const { data: lpData, error: lpErr } = await supabaseClient
      .from('lecturer_profiles')
      .upsert({
        user_id: newUser.id,
        staff_id: cleanStaffId,
        full_name: cleanName,
        email: cleanEmail,
        phone: phone || null,
        department: department || null,
        title: title || 'Lecturer',
        is_active: true,
        created_by: currentAdmin ? currentAdmin.id : null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' })
      .select()
      .single();
    if (lpErr) throw lpErr;

    return { data: lpData, error: null };
  } catch (error) {
    console.error('Failed to create lecturer account:', error);
    return { data: null, error };
  }
}

async function associateLecturerProfile({ userId, staffId, fullName, email, phone, department, title }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user: currentAdmin } } = await supabaseClient.auth.getUser();

    const { error: profErr } = await supabaseClient
      .from('profiles')
      .update({
        role: 'lecturer',
        staff_id: staffId,
        full_name: fullName,
        department: department || null,
        admin_permissions: [],
        updated_at: new Date().toISOString()
      })
      .eq('id', userId);
    if (profErr) throw profErr;

    const { data, error } = await supabaseClient
      .from('lecturer_profiles')
      .upsert({
        user_id: userId,
        staff_id: staffId,
        full_name: fullName,
        email,
        phone: phone || null,
        department: department || null,
        title: title || 'Lecturer',
        is_active: true,
        created_by: currentAdmin ? currentAdmin.id : null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' })
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to associate lecturer profile:', error);
    return { data: null, error };
  }
}

async function getLecturersWithAssignments() {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const [{ data: lecturers, error: lErr }, { data: assignments, error: aErr }] = await Promise.all([
      supabaseClient.from('lecturer_profiles').select('*').order('full_name'),
      supabaseClient
        .from('lecturer_course_assignments')
        .select('*, subjects(id, name, course_code, programme, academic_level)')
        .order('academic_year', { ascending: false })
    ]);
    if (lErr) throw lErr;
    if (aErr) throw aErr;

    const byLecturer = new Map();
    (assignments || []).forEach(a => {
      if (!byLecturer.has(a.lecturer_user_id)) byLecturer.set(a.lecturer_user_id, []);
      byLecturer.get(a.lecturer_user_id).push(a);
    });

    const enriched = (lecturers || []).map(l => ({
      ...l,
      assignments: byLecturer.get(l.user_id) || []
    }));
    return { data: enriched, error: null };
  } catch (error) {
    console.error('Failed to load lecturers:', error);
    return { data: null, error };
  }
}

async function updateLecturerProfile(userId, fields) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lecturer_profiles')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;

    const profSync = {};
    if (fields.full_name !== undefined) profSync.full_name = fields.full_name;
    if (fields.staff_id !== undefined) profSync.staff_id = fields.staff_id;
    if (fields.department !== undefined) profSync.department = fields.department;
    if (fields.phone !== undefined) profSync.phone = fields.phone;
    if (Object.keys(profSync).length > 0) {
      await supabaseClient.from('profiles').update(profSync).eq('id', userId);
    }
    return { data, error: null };
  } catch (error) {
    console.error('Failed to update lecturer:', error);
    return { data: null, error };
  }
}

async function toggleLecturerActive(userId, isActive) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lecturer_profiles')
      .update({ is_active: !!isActive, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to toggle lecturer status:', error);
    return { data: null, error };
  }
}

async function assignLecturerCourse({ lecturerUserId, subjectId, programme, academicLevel, semester, academicYear }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user: currentAdmin } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('lecturer_course_assignments')
      .upsert({
        lecturer_user_id: lecturerUserId,
        subject_id: subjectId,
        programme: (programme || 'General').trim(),
        academic_level: (academicLevel || 'All Levels').trim(),
        semester: (semester || 'Semester 1').trim(),
        academic_year: (academicYear || '2025/2026').trim(),
        is_active: true,
        assigned_by: currentAdmin ? currentAdmin.id : null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'lecturer_user_id,subject_id,academic_year,semester,programme,academic_level' })
      .select('*, subjects(id, name, course_code)')
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to assign course to lecturer:', error);
    return { data: null, error };
  }
}

async function updateLecturerAssignment(assignmentId, fields) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('lecturer_course_assignments')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', assignmentId)
      .select('*, subjects(id, name, course_code)')
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function removeLecturerAssignment(assignmentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('lecturer_course_assignments')
      .delete()
      .eq('id', assignmentId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    return { error };
  }
}

async function getStudentCourseEnrollments(filters = {}) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let query = supabaseClient
      .from('student_course_preferences')
      .select('*, subjects(id, name, course_code, programme, academic_level)');
    if (filters.userId) query = query.eq('user_id', filters.userId);
    if (filters.subjectId) query = query.eq('subject_id', filters.subjectId);
    const { data, error } = await query;
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.error('Failed to fetch student enrollments:', error);
    return { data: [], error };
  }
}

async function enrollStudentInCourse({ userId, subjectId, academicYear, semester, programme, academicLevel }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user: currentActor } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('student_course_preferences')
      .upsert({
        user_id: userId,
        subject_id: subjectId,
        academic_year: academicYear || '2025/2026',
        semester: semester || 'Semester 1',
        programme: programme || null,
        academic_level: academicLevel || null,
        enrollment_status: 'active',
        enrolled_by: currentActor ? currentActor.id : null
      }, { onConflict: 'user_id,subject_id' })
      .select('*, subjects(id, name)')
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to enroll student:', error);
    return { data: null, error };
  }
}

async function removeStudentEnrollment(enrollmentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient
      .from('student_course_preferences')
      .delete()
      .eq('id', enrollmentId);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    return { error };
  }
}

async function updateStudentAcademicMeta(userId, fields) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('profiles')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', userId)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function getCourseAssessments(filters = {}) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let query = supabaseClient
      .from('course_assessments')
      .select('*')
      .order('assessment_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (filters.subjectId) query = query.eq('subject_id', filters.subjectId);
    if (filters.academicYear) query = query.eq('academic_year', filters.academicYear);
    if (filters.semester) query = query.eq('semester', filters.semester);
    const { data, error } = await query;
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.warn('getCourseAssessments:', error.message || error);
    return { data: [], error };
  }
}

async function createCourseAssessment(payload) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('course_assessments')
      .insert([{ ...payload, lecturer_id: payload.lecturer_id || (user ? user.id : null) }])
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to create assessment:', error);
    return { data: null, error };
  }
}

async function updateCourseAssessment(id, updates) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('course_assessments')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function finalizeCourseAssessment(id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const { data, error } = await supabaseClient
      .from('course_assessments')
      .update({
        is_finalized: true,
        is_published: true,
        finalized_at: new Date().toISOString(),
        finalized_by: user ? user.id : null,
        updated_at: new Date().toISOString()
      })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    // Also lock individual score rows
    await supabaseClient
      .from('student_assessment_scores')
      .update({ is_finalized: true })
      .eq('assessment_id', id);
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function deleteCourseAssessment(id) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { error } = await supabaseClient.from('course_assessments').delete().eq('id', id);
    if (error) throw error;
    return { error: null };
  } catch (error) {
    return { error };
  }
}

async function getAssessmentScores(assessmentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('student_assessment_scores')
      .select('*')
      .eq('assessment_id', assessmentId);
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    return { data: [], error };
  }
}

async function getStudentAssessmentScores(studentId) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data, error } = await supabaseClient
      .from('student_assessment_scores')
      .select('*, course_assessments(*)')
      .eq('student_id', studentId)
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.warn('getStudentAssessmentScores:', error.message || error);
    return { data: [], error };
  }
}

async function upsertAssessmentScores(rows) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const payload = (rows || []).map(r => ({
      assessment_id: r.assessment_id,
      student_id: r.student_id,
      marks_obtained: Number(r.marks_obtained),
      lecturer_comment: r.lecturer_comment || null,
      recorded_by: user ? user.id : null
    }));
    const { data, error } = await supabaseClient
      .from('student_assessment_scores')
      .upsert(payload, { onConflict: 'assessment_id,student_id' })
      .select();
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.error('Failed to save assessment scores:', error);
    return { data: null, error };
  }
}

async function markManualAttendance({ sessionId, courseId, studentId, fullName, indexNumber, attendanceStatus, notes }) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    const { data: { user } } = await supabaseClient.auth.getUser();
    const status = ['present', 'absent', 'late'].includes(attendanceStatus) ? attendanceStatus : 'present';
    const verificationStatus = status === 'absent' ? 'rejected' : 'verified';
    const { data, error } = await supabaseClient
      .from('attendance_submissions')
      .upsert({
        session_id: sessionId,
        course_id: courseId || null,
        user_id: studentId,
        full_name: fullName || 'Student',
        index_number: indexNumber || 'N/A',
        attendance_status: status,
        verification_status: verificationStatus,
        is_within_radius: status !== 'absent',
        marked_by: user ? user.id : null,
        notes: notes || null,
        submitted_at: new Date().toISOString()
      }, { onConflict: 'session_id,user_id' })
      .select()
      .single();
    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('Failed to mark attendance:', error);
    return { data: null, error };
  }
}

async function getAcademicAuditLogs(options = {}) {
  try {
    if (!supabaseClient) throw new Error('Supabase not initialized');
    let query = supabaseClient
      .from('academic_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(options.limit || 100);
    if (options.actorId) query = query.eq('actor_id', options.actorId);
    if (options.courseId) query = query.eq('course_id', options.courseId);
    const { data, error } = await query;
    if (error) throw error;
    return { data: data || [], error: null };
  } catch (error) {
    console.warn('getAcademicAuditLogs:', error.message || error);
    return { data: [], error };
  }
}

window.PrepTrackGrade = {
  getGrade(percentage) {
    const pct = Number(percentage);
    if (!Number.isFinite(pct)) return '—';
    if (pct >= 80) return 'A1';
    if (pct >= 70) return 'B2';
    if (pct >= 65) return 'B3';
    if (pct >= 60) return 'C4';
    if (pct >= 55) return 'C5';
    if (pct >= 50) return 'C6';
    if (pct >= 45) return 'D7';
    if (pct >= 40) return 'E8';
    return 'F9';
  },
  getGradeBadgeClass(percentage) {
    const pct = Number(percentage);
    if (!Number.isFinite(pct)) return 'grade-c';
    if (pct >= 75) return 'grade-a';
    if (pct >= 60) return 'grade-b';
    if (pct >= 50) return 'grade-c';
    return 'grade-d';
  }
};

window.supaDB = {
  createProfile,
  getProfile,
  updateProfile,
  saveExamResult,
  getExamHistory,
  checkDuplicateSubmission,
  recordSubmission,
  getSubjects,
  addSubject,
  updateSubject,
  deleteSubject,
  getAllStudents,
  getAllExamResults,
  deleteStudentProfile,
  blockStudent,
  unblockStudent,
  getScheduledExams,
  createScheduledExam,
  updateScheduledExam,
  deleteScheduledExam,
  getExamRankings,
  getPublicDisplayNames,
  createLecturerAccount,
  associateLecturerProfile,
  getLecturersWithAssignments,
  updateLecturerProfile,
  toggleLecturerActive,
  assignLecturerCourse,
  updateLecturerAssignment,
  removeLecturerAssignment,
  getStudentCourseEnrollments,
  enrollStudentInCourse,
  removeStudentEnrollment,
  updateStudentAcademicMeta,
  getCourseAssessments,
  createCourseAssessment,
  updateCourseAssessment,
  finalizeCourseAssessment,
  deleteCourseAssessment,
  getAssessmentScores,
  getStudentAssessmentScores,
  upsertAssessmentScores,
  markManualAttendance,
  getAcademicAuditLogs,
  uploadLessonFile,
  deleteStorageFile,
  uploadAvatar,
  createLesson,
  updateLesson,
  getLessons,
  deleteLesson,
  toggleLessonLike,
  getLessonLikes,
  addLessonComment,
  getLessonComments,
  getAllLessonLikes,
  getAllLessonComments,
  uploadPastQuestionFile,
  createPastQuestion,
  updatePastQuestion,
  getPastQuestions,
  deletePastQuestion,
  togglePastQuestionLike,
  getAllPastQuestionLikes,
  addPastQuestionComment,
  getPastQuestionComments,
  getAllPastQuestionComments,
  deletePastQuestionComment
};

/**
 * Check if the current admin has a specific granular permission.
 * Super admin (atoopase@gmail.com) always returns true.
 * 
 * SECURITY NOTE:
 * Frontend permission checks are DISPLAY-ONLY security (used to hide/disable UI controls).
 * Actual data protection, mutations, and query restrictions are strictly enforced server-side
 * via PostgreSQL Row Level Security (RLS) policies and security definer functions in Supabase.
 */
window.hasAdminPermission = function(feature) {
  const adminEmail = localStorage.getItem('preptrack_admin_email') || localStorage.getItem('ntc_admin_email');
  if (adminEmail === 'atoopase@gmail.com') return true;

  const userRole = localStorage.getItem('preptrack_user_role');
  const isLecturer = userRole === 'lecturer' || localStorage.getItem('preptrack_is_lecturer') === 'true';
  if (isLecturer) {
    return ['manage_students', 'manage_users', 'manage_attendance', 'manage_exams', 'view_results'].includes(feature);
  }
  
  try {
    const rawPerms = localStorage.getItem('preptrack_admin_permissions') || localStorage.getItem('ntc_admin_permissions');
    const perms = JSON.parse(rawPerms || '[]');
    // Support aliases for permissions
    if (feature === 'manage_students' || feature === 'manage_users') {
      return perms.includes('manage_students') || perms.includes('manage_users');
    }
    if (feature === 'manage_materials' || feature === 'manage_lessons') {
      return perms.includes('manage_materials') || perms.includes('manage_lessons');
    }
    if (feature === 'manage_past_questions') {
      return perms.includes('manage_past_questions') || perms.includes('manage_materials') || perms.includes('manage_lessons');
    }
    return perms.includes(feature);
  } catch (e) {
    return false;
  }
};
>>>>>>> aedbf24 (Add TA feature, PWA icons, and DB migrations)
