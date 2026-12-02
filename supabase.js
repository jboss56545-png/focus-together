// Supabase Configuration
const SUPABASE_URL = 'YOUR_SUPABASE_URL';
const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY';

// Initialize Supabase client
let supabaseClient = null;
let currentUser = null;
let currentGroup = null;
let timerInterval = null;
let timerStartTime = null;
let timerPaused = false;
let elapsedSeconds = 0;
let presenceChannel = null;

// Initialize Supabase
async function initSupabase() {
    try {
        const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
        supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        
        // Check if user is already logged in
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session) {
            await handleAuthSuccess(session.user);
        }
    } catch (error) {
        console.error('Failed to initialize Supabase:', error);
        showError('loginError', 'Failed to connect to server. Please refresh the page.');
    }
}

// Authentication Functions
async function handleLogin(event) {
    event.preventDefault();
    
    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;
    
    try {
        const { data, error } = await supabaseClient.auth.signInWithPassword({
            email,
            password
        });
        
        if (error) throw error;
        
        await handleAuthSuccess(data.user);
    } catch (error) {
        showError('loginError', error.message || 'Login failed. Please check your credentials.');
    }
}

async function handleRegister(event) {
    event.preventDefault();
    
    const name = document.getElementById('regName').value;
    const email = document.getElementById('regEmail').value;
    const password = document.getElementById('regPassword').value;
    const inviteCode = document.getElementById('regInviteCode').value.trim().toUpperCase();
    
    try {
        // Validate invite code using RPC function
        const { data: inviteData, error: inviteError } = await supabaseClient.rpc('validate_invite_code', {
            p_code: inviteCode
        });
        
        if (inviteError || !inviteData.valid) {
            throw new Error('Invalid or expired invitation code');
        }
        
        if (inviteData.group_full) {
            throw new Error('This group has reached maximum capacity (20 members)');
        }
        
        // Create user account
        const { data: authData, error: authError } = await supabaseClient.auth.signUp({
            email,
            password,
            options: {
                data: {
                    full_name: name
                }
            }
        });
        
        if (authError) throw authError;
        
        // Redeem invite code and add to group
        const { error: redeemError } = await supabaseClient.rpc('redeem_invite_code', {
            p_user_id: authData.user.id,
            p_code: inviteCode
        });
        
        if (redeemError) throw redeemError;
        
        showSuccess('registerSuccess', 'Account created successfully! You can now log in.');
        setTimeout(() => showLogin(), 2000);
        
    } catch (error) {
        showError('registerError', error.message || 'Registration failed. Please try again.');
    }
}

async function handleLogout() {
    try {
        // Leave study room if active
        if (presenceChannel) {
            await leaveStudyRoom();
        }
        
        await supabaseClient.auth.signOut();
        location.reload();
    } catch (error) {
        console.error('Logout error:', error);
    }
}

async function handleAuthSuccess(user) {
    currentUser = user;
    
    // Fetch user profile and group info
    const { data: profile, error } = await supabaseClient
        .from('profiles')
        .select('*, groups(name, id)')
        .eq('id', user.id)
        .single();
    
    if (error) {
        console.error('Error fetching profile:', error);
        return;
    }
    
    currentGroup = profile.groups;
    
    // Update UI
    updateUserInfo(profile);
    
    // Show app
    document.getElementById('authContainer').style.display = 'none';
    document.getElementById('appContainer').style.display = 'block';
    
    // Load dashboard data
    await loadDashboard();
    
    // Setup realtime subscriptions
    setupRealtimeSubscriptions();
}

function updateUserInfo(profile) {
    const initials = profile.full_name.split(' ').map(n => n[0]).join('').toUpperCase();
    
    document.getElementById('userName').textContent = profile.full_name;
    document.getElementById('userGroup').textContent = `Group: ${profile.groups.name}`;
    document.getElementById('userAvatar').textContent = initials;
    
    // Profile page
    document.getElementById('profileName').textContent = profile.full_name;
    document.getElementById('profileEmail').textContent = currentUser.email;
    document.getElementById('profileGroup').textContent = `Group: ${profile.groups.name}`;
    document.getElementById('profileAvatar').textContent = initials;
    document.getElementById('dailyTarget').value = profile.daily_target_minutes || 60;
}

// Navigation
function navigateTo(section) {
    // Hide all sections
    document.querySelectorAll('.content-section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    
    // Show selected section
    document.getElementById(section).classList.add('active');
    event.target.closest('.nav-link').classList.add('active');
    
    // Update title
    const titles = {
        dashboard: 'Dashboard',
        studyRoom: 'Study Room',
        leaderboard: 'Leaderboard',
        challenges: 'Challenges',
        profile: 'Profile'
    };
    document.getElementById('pageTitle').textContent = titles[section];
    
    // Load section data
    switch(section) {
        case 'dashboard':
            loadDashboard();
            break;
        case 'studyRoom':
            joinStudyRoom();
            break;
        case 'leaderboard':
            loadLeaderboard();
            break;
        case 'challenges':
            loadChallenges();
            break;
        case 'profile':
            loadProfile();
            break;
    }
    
    // Close mobile sidebar
    if (window.innerWidth <= 768) {
        document.getElementById('sidebar').classList.remove('open');
    }
}

function toggleSidebar() {
    document.getElementById('sidebar').classList.toggle('open');
}

// Dashboard Functions
async function loadDashboard() {
    try {
        // Get user stats
        const { data: stats } = await supabaseClient.rpc('get_user_stats', {
            p_user_id: currentUser.id
        });
        
        if (stats) {
            document.getElementById('totalStudyTime').textContent = formatHours(stats.total_hours);
            document.getElementById('sessionsCompleted').textContent = stats.total_sessions;
            document.getElementById('currentStreak').textContent = `${stats.current_streak} days`;
        }
        
        // Get weekly rank
        const { data: rankings } = await supabaseClient.rpc('get_weekly_rankings', {
            p_group_id: currentGroup.id
        });
        
        if (rankings && rankings.length > 0) {
            const userRank = rankings.findIndex(r => r.user_id === currentUser.id) + 1;
            document.getElementById('weeklyRank').textContent = userRank > 0 ? `#${userRank}` : '#-';
        }
        
        // Get today's sessions
        const today = new Date().toISOString().split('T')[0];
        const { data: todaySessions } = await supabaseClient
            .from('study_sessions')
            .select('*')
            .eq('user_id', currentUser.id)
            .gte('start_time', `${today}T00:00:00`)
            .order('start_time', { ascending: false });
        
        if (todaySessions && todaySessions.length > 0) {
            const totalMinutes = todaySessions.reduce((sum, s) => sum + Math.floor(s.duration_seconds / 60), 0);
            const target = parseInt(document.getElementById('dailyTarget').value) || 60;
            const percentage = Math.min((totalMinutes / target) * 100, 100);
            
            document.getElementById('dailyProgress').innerHTML = `
                <div style="margin-bottom: 15px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
                        <span style="font-weight: 600;">Daily Progress</span>
                        <span>${totalMinutes}/${target} minutes</span>
                    </div>
                    <div class="progress-bar">
                        <div class="progress-fill" style="width: ${percentage}%"></div>
                    </div>
                </div>
                <p style="color: var(--gray);">${todaySessions.length} session${todaySessions.length !== 1 ? 's' : ''} completed today</p>
            `;
        }
        
    } catch (error) {
        console.error('Error loading dashboard:', error);
    }
}

// Study Room Functions
async function joinStudyRoom() {
    try {
        // Join presence channel
        presenceChannel = supabaseClient.channel(`study_room:${currentGroup.id}`);
        
        presenceChannel
            .on('presence', { event: 'sync' }, () => {
                updateParticipantsList();
            })
            .on('presence', { event: 'join' }, ({ key, newPresences }) => {
                console.log('User joined:', newPresences);
                updateParticipantsList();
            })
            .on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
                console.log('User left:', leftPresences);
                updateParticipantsList();
            })
            .subscribe(async (status) => {
                if (status === 'SUBSCRIBED') {
                    await presenceChannel.track({
                        user_id: currentUser.id,
                        user_name: currentUser.user_metadata.full_name,
                        online_at: new Date().toISOString()
                    });
                    
                    updateRoomStatus(true);
                }
            });
        
    } catch (error) {
        console.error('Error joining study room:', error);
    }
}

async function leaveStudyRoom() {
    if (presenceChannel) {
        await presenceChannel.untrack();
        await supabaseClient.removeChannel(presenceChannel);
        presenceChannel = null;
        updateRoomStatus(false);
    }
}

function updateRoomStatus(isActive) {
    const statusEl = document.getElementById('roomStatus');
    const statusText = document.getElementById('roomStatusText');
    const dot = statusEl.querySelector('.status-dot');
    
    if (isActive) {
        statusEl.className = 'room-status active';
        statusText.textContent = 'Live';
        dot.className = 'status-dot active';
    } else {
        statusEl.className = 'room-status inactive';
        statusText.textContent = 'Offline';
        dot.className = 'status-dot inactive';
    }
}

function updateParticipantsList() {
    const presences = presenceChannel.presenceState();
    const participants = Object.values(presences).flat();
    
    document.getElementById('onlineCount').textContent = participants.length;
    
    const listEl = document.getElementById('participantsList');
    
    if (participants.length === 0) {
        listEl.innerHTML = '<p style="color: var(--gray); text-align: center; grid-column: 1/-1;">No participants online</p>';
        return;
    }
    
    listEl.innerHTML = participants.map(p => {
        const initials = p.user_name.split(' ').map(n => n[0]).join('').toUpperCase();
        return `
            <div class="participant">
                <div class="participant-avatar">${initials}</div>
                <div class="participant-name">${p.user_name}</div>
                <div class="participant-status">Online</div>
            </div>
        `;
    }).join('');
}

// Timer Functions
function startTimer() {
    if (!timerStartTime) {
        timerStartTime = Date.now() - (elapsedSeconds * 1000);
    }
    
    timerPaused = false;
    timerInterval = setInterval(updateTimer, 1000);
    
    document.querySelector('.timer-btn.start').classList.add('hidden');
    document.querySelector('.timer-btn.pause').classList.remove('hidden');
    document.querySelector('.timer-btn.stop').classList.remove('hidden');
}

function pauseTimer() {
    timerPaused = true;
    clearInterval(timerInterval);
    
    document.querySelector('.timer-btn.pause').classList.add('hidden');
    document.querySelector('.timer-btn.start').classList.remove('hidden');
    document.querySelector('.timer-btn.start').innerHTML = '<i class="fas fa-play"></i> Resume';
}

async function stopTimer() {
    clearInterval(timerInterval);
    
    if (elapsedSeconds >= 60) { // Minimum 1 minute session
        await saveStudySession(elapsedSeconds);
    }
    
    resetTimer();
}

function resetTimer() {
    timerStartTime = null;
    timerPaused = false;
    elapsedSeconds = 0;
    clearInterval(timerInterval);
    
    document.getElementById('timerDisplay').textContent = '00:00:00';
    document.querySelector('.timer-btn.start').classList.remove('hidden');
    document.querySelector('.timer-btn.start').innerHTML = '<i class="fas fa-play"></i> Start';
    document.querySelector('.timer-btn.pause').classList.add('hidden');
    document.querySelector('.timer-btn.stop').classList.add('hidden');
}

function updateTimer() {
    if (!timerPaused && timerStartTime) {
        elapsedSeconds = Math.floor((Date.now() - timerStartTime) / 1000);
        document.getElementById('timerDisplay').textContent = formatTime(elapsedSeconds);
    }
}

async function saveStudySession(durationSeconds) {
    try {
        const { error } = await supabaseClient.rpc('create_study_session', {
            p_user_id: currentUser.id,
            p_duration_seconds: durationSeconds
        });
        
        if (error) throw error;
        
        alert(`Study session saved! Duration: ${formatTime(durationSeconds)}`);
        
        // Reload dashboard
        await loadDashboard();
        
    } catch (error) {
        console.error('Error saving session:', error);
        alert('Failed to save study session. Please try again.');
    }
}

// Leaderboard Functions
async function loadLeaderboard() {
    try {
        const { data: rankings, error } = await supabaseClient.rpc('get_weekly_rankings', {
            p_group_id: currentGroup.id
        });
        
        if (error) throw error;
        
        const tbody = document.getElementById('leaderboardBody');
        
        if (!rankings || rankings.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--gray);">No data available</td></tr>';
            return;
        }
        
        tbody.innerHTML = rankings.map((rank, index) => {
            let rankClass = '';
            if (index === 0) rankClass = 'gold';
            else if (index === 1) rankClass = 'silver';
            else if (index === 2) rankClass = 'bronze';
            
            const initials = rank.user_name.split(' ').map(n => n[0]).join('').toUpperCase();
            
            return `
                <tr>
                    <td><span class="rank ${rankClass}">${index + 1}</span></td>
                    <td>
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <div class="user-avatar" style="width: 35px; height: 35px; font-size: 0.9em;">${initials}</div>
                            ${rank.user_name}
                        </div>
                    </td>
                    <td>${formatHours(rank.total_hours)}</td>
                    <td>${rank.total_sessions}</td>
                    <td><strong>${rank.points}</strong></td>
                </tr>
            `;
        }).join('');
        
    } catch (error) {
        console.error('Error loading leaderboard:', error);
    }
}

// Challenges Functions
async function loadChallenges() {
    try {
        const { data: challenges, error } = await supabaseClient
            .from('challenges')
            .select('*')
            .eq('group_id', currentGroup.id)
            .order('end_date', { ascending: true });
        
        if (error) throw error;
        
        const container = document.getElementById('challengesList');
        
        if (!challenges || challenges.length === 0) {
            container.innerHTML = '<p style="color: var(--gray); text-align: center; padding: 40px;">No active challenges</p>';
            return;
        }
        
        container.innerHTML = challenges.map(challenge => {
            const endDate = new Date(challenge.end_date);
            const now = new Date();
            const isActive = endDate > now;
            const badgeClass = isActive ? 'badge-active' : 'badge-completed';
            const badgeText = isActive ? 'Active' : 'Completed';
            
            // Calculate progress (mock - would need actual user progress)
            const progress = Math.random() * 100;
            
            return `
                <div class="challenge-card">
                    <div class="challenge-header">
                        <div class="challenge-title">${challenge.title}</div>
                        <span class="challenge-badge ${badgeClass}">${badgeText}</span>
                    </div>
                    <p style="color: var(--gray); margin-bottom: 15px;">${challenge.description || 'No description'}</p>
                    <div style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                        <span>Target: ${challenge.target_hours} hours</span>
                        <span>Ends: ${endDate.toLocaleDateString()}</span>
                    </div>
                    <div class="progress-bar">
                        <div class="progress-fill" style="width: ${progress}%"></div>
                    </div>
                    <p style="font-size: 0.9em; color: var(--gray);">${Math.round(progress)}% complete</p>
                </div>
            `;
        }).join('');
        
    } catch (error) {
        console.error('Error loading challenges:', error);
    }
}

function showCreateChallenge() {
    // Set default end date to 7 days from now
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 7);
    document.getElementById('challengeEndDate').value = endDate.toISOString().split('T')[0];
    
    document.getElementById('createChallengeModal').classList.add('active');
}

async function createChallenge(event) {
    event.preventDefault();
    
    const title = document.getElementById('challengeTitle').value;
    const description = document.getElementById('challengeDescription').value;
    const targetHours = parseInt(document.getElementById('challengeTargetHours').value);
    const endDate = document.getElementById('challengeEndDate').value;
    
    try {
        const { error } = await supabaseClient
            .from('challenges')
            .insert({
                group_id: currentGroup.id,
                created_by: currentUser.id,
                title,
                description,
                target_hours: targetHours,
                end_date: endDate
            });
        
        if (error) throw error;
        
        closeModal('createChallengeModal');
        await loadChallenges();
        
        // Reset form
        event.target.reset();
        
    } catch (error) {
        alert('Failed to create challenge: ' + error.message);
    }
}

// Profile Functions
async function loadProfile() {
    try {
        // Get detailed stats
        const { data: stats } = await supabaseClient.rpc('get_user_stats', {
            p_user_id: currentUser.id
        });
        
        if (stats) {
            document.getElementById('profileTotalTime').textContent = formatHours(stats.total_hours);
            document.getElementById('profileTotalSessions').textContent = stats.total_sessions;
            document.getElementById('profileAvgSession').textContent = 
                stats.total_sessions > 0 ? `${Math.round(stats.total_hours * 60 / stats.total_sessions)}m` : '0m';
        }
        
        // Generate monthly report
        await generateMonthlyReport();
        
    } catch (error) {
        console.error('Error loading profile:', error);
    }
}

async function updateDailyTarget() {
    const target = parseInt(document.getElementById('dailyTarget').value);
    
    try {
        const { error } = await supabaseClient
            .from('profiles')
            .update({ daily_target_minutes: target })
            .eq('id', currentUser.id);
        
        if (error) throw error;
        
        alert('Daily target updated successfully!');
        await loadDashboard();
        
    } catch (error) {
        alert('Failed to update target: ' + error.message);
    }
}

async function generateMonthlyReport() {
    try {
        const now = new Date();
        const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
        
        const { data: sessions } = await supabaseClient
            .from('study_sessions')
            .select('*')
            .eq('user_id', currentUser.id)
            .gte('start_time', firstDay)
            .order('start_time', { ascending: false });
        
        const container = document.getElementById('monthlyReport');
        
        if (!sessions || sessions.length === 0) {
            container.innerHTML = '<p style="color: var(--gray);">No sessions this month</p>';
            return;
        }
        
        const totalMinutes = sessions.reduce((sum, s) => sum + Math.floor(s.duration_seconds / 60), 0);
        const avgPerDay = Math.round(totalMinutes / now.getDate());
        
        container.innerHTML = `
            <div class="stats-row" style="margin-top: 15px;">
                <div class="stat-item">
                    <div class="number">${formatHours(totalMinutes / 60)}</div>
                    <div class="label">This Month</div>
                </div>
                <div class="stat-item">
                    <div class="number">${sessions.length}</div>
                    <div class="label">Sessions</div>
                </div>
                <div class="stat-item">
                    <div class="number">${avgPerDay}m</div>
                    <div class="label">Daily Avg</div>
                </div>
            </div>
        `;
        
    } catch (error) {
        console.error('Error generating report:', error);
    }
}

// Realtime Subscriptions
function setupRealtimeSubscriptions() {
    // Subscribe to study sessions changes
    supabaseClient
        .channel('public:study_sessions')
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'study_sessions',
            filter: `user_id=eq.${currentUser.id}`
        }, (payload) => {
            console.log('Study session changed:', payload);
            loadDashboard();
        })
        .subscribe();
    
    // Subscribe to challenges changes
    if (currentGroup) {
        supabaseClient
            .channel('public:challenges')
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'challenges',
                filter: `group_id=eq.${currentGroup.id}`
            }, (payload) => {
                console.log('Challenge changed:', payload);
                if (document.getElementById('challenges').classList.contains('active')) {
                    loadChallenges();
                }
            })
            .subscribe();
    }
}

// Utility Functions
function formatTime(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatHours(hours) {
    if (hours < 1) {
        return `${Math.round(hours * 60)}m`;
    }
    return `${hours.toFixed(1)}h`;
}

function showError(elementId, message) {
    const el = document.getElementById(elementId);
    el.textContent = message;
    el.style.display = 'block';
    setTimeout(() => el.style.display = 'none', 5000);
}

function showSuccess(elementId, message) {
    const el = document.getElementById(elementId);
    el.textContent = message;
    el.style.display = 'block';
    setTimeout(() => el.style.display = 'none', 5000);
}

function showLogin() {
    document.getElementById('loginForm').classList.remove('hidden');
    document.getElementById('registerForm').classList.add('hidden');
}

function showRegister() {
    document.getElementById('loginForm').classList.add('hidden');
    document.getElementById('registerForm').classList.remove('hidden');
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
}

// Close modal when clicking outside
window.onclick = function(event) {
    if (event.target.classList.contains('modal')) {
        event.target.classList.remove('active');
    }
}

// Initialize app
document.addEventListener('DOMContentLoaded', initSupabase);
