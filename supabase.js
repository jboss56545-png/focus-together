// Supabase Configuration
const SUPABASE_URL = 'https://krpmhpvixpvnzaspmdrr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_M6v9Jzh0bWOtqmD8lEX7ng_aFQU4bME';

// Initialize Supabase client
let supabaseClient = null;
let currentUser = null;
let currentGroup = null;
let userRole = null; // 'owner', 'admin', or 'member'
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
        
        // Check if this is the first user
        await checkFirstUserSetup();
    } catch (error) {
        console.error('Failed to initialize Supabase:', error);
        showError('loginError', 'Failed to connect to server. Please refresh the page.');
    }
}

// Check if this is the first user setup
async function checkFirstUserSetup() {
    try {
        const { count, error } = await supabaseClient
            .from('groups')
            .select('*', { count: 'exact', head: true });
        
        if (error) {
            console.error('Error checking groups:', error);
            return;
        }
        
        // If no groups exist, show info message on register form
        if (count === 0) {
            const infoEl = document.getElementById('registerInfo');
            const subtitleEl = document.getElementById('registerSubtitle');
            const inviteGroupEl = document.getElementById('inviteCodeGroup');
            
            if (infoEl && subtitleEl && inviteGroupEl) {
                infoEl.textContent = '🎉 You\'re the first user! You\'ll automatically create the first study group and become its owner.';
                infoEl.style.display = 'block';
                subtitleEl.textContent = 'Create the first study group and become its owner';
                inviteGroupEl.style.display = 'none';
            }
        }
    } catch (error) {
        console.error('Error in first user check:', error);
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
    const inviteCode = document.getElementById('regInviteCode')?.value?.trim().toUpperCase();
    
    try {
        // Check if groups exist
        const { count: groupCount } = await supabaseClient
            .from('groups')
            .select('*', { count: 'exact', head: true });
        
        const isFirstUser = groupCount === 0;
        
        // Validate invite code if not first user
        if (!isFirstUser) {
            if (!inviteCode) {
                throw new Error('Invitation code is required');
            }
            
            const { data: inviteData, error: inviteError } = await supabaseClient
                .from('invitations')
                .select('*, groups(max_members)')
                .eq('invite_code', inviteCode)
                .gt('expires_at', new Date().toISOString())
                .single();
            
            if (inviteError || !inviteData) {
                throw new Error('Invalid or expired invitation code');
            }
            
            if (inviteData.uses >= inviteData.max_uses) {
                throw new Error('This invitation has reached its maximum uses');
            }
            
            // Check group member count
            const { count: memberCount, error: countError } = await supabaseClient
                .from('group_members')
                .select('*', { count: 'exact', head: true })
                .eq('group_id', inviteData.group_id);
            
            if (countError) throw countError;
            
            if (memberCount >= inviteData.groups.max_members) {
                throw new Error('This group has reached maximum capacity (20 members)');
            }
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
        
        if (isFirstUser) {
            // First user - create group and make them owner
            const { error: setupError } = await supabaseClient.rpc('setup_first_owner', {
                p_user_id: authData.user.id,
                p_group_name: `${name}'s Study Group`
            });
            
            if (setupError) throw setupError;
            
            showSuccess('registerSuccess', 'Welcome! You\'ve created the first study group and are now its owner. You can now log in.');
        } else {
            // Regular user - join with invite code
            const { error: joinError } = await supabaseClient.rpc('join_group_with_invite', {
                p_user_id: authData.user.id,
                p_invite_code: inviteCode
            });
            
            if (joinError) throw joinError;
            
            showSuccess('registerSuccess', 'Account created successfully! You can now log in.');
        }
        
        setTimeout(() => showLogin(), 3000);
        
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
    
    // Fetch user's group membership and role
    const { data: membership, error: membershipError } = await supabaseClient
        .from('group_members')
        .select('*, groups(*)')
        .eq('user_id', user.id)
        .single();
    
    if (membershipError) {
        console.error('Error fetching membership:', membershipError);
        currentGroup = null;
        userRole = null;
    } else {
        currentGroup = membership.groups;
        userRole = membership.role;
    }
    
    // Update UI
    updateUserInfo(user);
    
    // Show app
    document.getElementById('authContainer').style.display = 'none';
    document.getElementById('appContainer').style.display = 'block';
    
    // Show/hide owner controls
    if (userRole === 'owner') {
        document.getElementById('manageGroupNavItem').style.display = 'block';
    }
    
    // Load dashboard data
    await loadDashboard();
    
    // Setup realtime subscriptions
    setupRealtimeSubscriptions();
}

function updateUserInfo(user) {
    const fullName = user.user_metadata?.full_name || user.email?.split('@')[0] || 'User';
    const initials = fullName.split(' ').map(n => n[0]).join('').toUpperCase();
    
    let groupDisplay = currentGroup ? `Group: ${currentGroup.name}` : 'No Group';
    if (userRole === 'owner') {
        groupDisplay += ' <span class="owner-badge">OWNER</span>';
    }
    
    document.getElementById('userName').innerHTML = fullName + (userRole === 'owner' ? ' <span class="owner-badge">OWNER</span>' : '');
    document.getElementById('userGroup').innerHTML = groupDisplay;
    document.getElementById('userAvatar').textContent = initials;
    
    // Profile page
    document.getElementById('profileName').textContent = fullName;
    document.getElementById('profileEmail').textContent = user.email;
    document.getElementById('profileGroup').innerHTML = groupDisplay;
    document.getElementById('profileAvatar').textContent = initials;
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
        profile: 'Profile',
        manageGroup: 'Manage Group'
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
        case 'manageGroup':
            loadManageGroup();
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
        if (!currentUser) return;
        
        // Get user stats from study_sessions
        const { data: sessions } = await supabaseClient
            .from('study_sessions')
            .select('duration_seconds, start_time')
            .eq('user_id', currentUser.id);
        
        let totalSeconds = 0;
        let totalSessions = 0;
        let streak = 0;
        
        if (sessions && sessions.length > 0) {
            totalSessions = sessions.length;
            totalSeconds = sessions.reduce((sum, s) => sum + s.duration_seconds, 0);
            
            // Calculate streak
            const uniqueDays = [...new Set(sessions.map(s => 
                new Date(s.start_time).toDateString()
            ))].sort((a, b) => new Date(b) - new Date(a));
            
            // Simple streak calculation
            let expectedDate = new Date();
            for (const dayStr of uniqueDays) {
                const day = new Date(dayStr);
                if (Math.abs(expectedDate - day) < 2 * 24 * 60 * 60 * 1000) {
                    streak++;
                    expectedDate.setDate(expectedDate.getDate() - 1);
                } else {
                    break;
                }
            }
        }
        
        const totalHours = (totalSeconds / 3600).toFixed(1);
        
        document.getElementById('totalStudyTime').textContent = `${totalHours}h`;
        document.getElementById('sessionsCompleted').textContent = totalSessions;
        document.getElementById('currentStreak').textContent = `${streak} days`;
        
        // Get weekly rank
        if (currentGroup) {
            const { data: rankings } = await supabaseClient
                .from('study_sessions')
                .select('user_id, duration_seconds')
                .eq('group_id', currentGroup.id)
                .gte('start_time', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
            
            if (rankings) {
                // Calculate points per user
                const userPoints = {};
                rankings.forEach(s => {
                    if (!userPoints[s.user_id]) {
                        userPoints[s.user_id] = { hours: 0, sessions: 0 };
                    }
                    userPoints[s.user_id].hours += s.duration_seconds / 3600;
                    userPoints[s.user_id].sessions++;
                });
                
                const sortedUsers = Object.entries(userPoints)
                    .sort((a, b) => b[1].hours - a[1].hours);
                
                const userRank = sortedUsers.findIndex(([id]) => id === currentUser.id) + 1;
                document.getElementById('weeklyRank').textContent = userRank > 0 ? `#${userRank}` : '#-';
            }
        }
        
        // Today's progress
        const today = new Date().toDateString();
        const todaySessions = sessions?.filter(s => 
            new Date(s.start_time).toDateString() === today
        ) || [];
        
        if (todaySessions.length > 0) {
            const todayMinutes = Math.floor(todaySessions.reduce((sum, s) => sum + s.duration_seconds, 0) / 60);
            const target = 60; // Default target
            const percentage = Math.min((todayMinutes / target) * 100, 100);
            
            document.getElementById('dailyProgress').innerHTML = `
                <div style="margin-bottom: 15px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
                        <span style="font-weight: 600;">Daily Progress</span>
                        <span>${todayMinutes}/${target} minutes</span>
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
    if (!currentGroup) {
        document.getElementById('participantsList').innerHTML = 
            '<p style="color: var(--gray); text-align: center; grid-column: 1/-1;">Join a group to access the study room</p>';
        return;
    }
    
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
                    const fullName = currentUser.user_metadata?.full_name || currentUser.email?.split('@')[0] || 'User';
                    await presenceChannel.track({
                        user_id: currentUser.id,
                        user_name: fullName,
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
    if (!presenceChannel) return;
    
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
    if (!currentGroup) {
        alert('You must join a group to save study sessions');
        return;
    }
    
    try {
        const { error } = await supabaseClient
            .from('study_sessions')
            .insert({
                user_id: currentUser.id,
                group_id: currentGroup.id,
                duration_seconds: durationSeconds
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
    if (!currentGroup) {
        document.getElementById('leaderboardBody').innerHTML = 
            '<tr><td colspan="5" style="text-align: center; color: var(--gray);">Join a group to view leaderboard</td></tr>';
        return;
    }
    
    try {
        const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        
        // Get all group members
        const { data: members } = await supabaseClient
            .from('group_members')
            .select('user_id')
            .eq('group_id', currentGroup.id);
        
        if (!members || members.length === 0) {
            document.getElementById('leaderboardBody').innerHTML = 
                '<tr><td colspan="5" style="text-align: center; color: var(--gray);">No members in group</td></tr>';
            return;
        }
        
        // Get study sessions for this week
        const { data: sessions } = await supabaseClient
            .from('study_sessions')
            .select('user_id, duration_seconds')
            .eq('group_id', currentGroup.id)
            .gte('start_time', weekAgo);
        
        // Calculate stats per user
        const userStats = {};
        members.forEach(m => {
            userStats[m.user_id] = { hours: 0, sessions: 0, points: 0 };
        });
        
        if (sessions) {
            sessions.forEach(s => {
                if (userStats[s.user_id]) {
                    userStats[s.user_id].hours += s.duration_seconds / 3600;
                    userStats[s.user_id].sessions++;
                }
            });
        }
        
        // Calculate points and sort
        const rankings = Object.entries(userStats).map(([userId, stats]) => {
            stats.points = Math.round(stats.hours * 10 + stats.sessions * 5);
            return { user_id: userId, ...stats };
        }).sort((a, b) => b.points - a.points);
        
        const tbody = document.getElementById('leaderboardBody');
        
        if (rankings.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--gray);">No data available</td></tr>';
            return;
        }
        
        // Fetch user names from metadata
        const userIds = rankings.map(r => r.user_id);
        
        tbody.innerHTML = rankings.map((rank, index) => {
            let rankClass = '';
            if (index === 0) rankClass = 'gold';
            else if (index === 1) rankClass = 'silver';
            else if (index === 2) rankClass = 'bronze';
            
            // We'll use a placeholder name since we can't easily fetch all user metadata
            const userName = `Member ${index + 1}`;
            const initials = userName.split(' ').map(n => n[0]).join('').toUpperCase();
            
            return `
                <tr>
                    <td><span class="rank ${rankClass}">${index + 1}</span></td>
                    <td>
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <div class="user-avatar" style="width: 35px; height: 35px; font-size: 0.9em;">${initials}</div>
                            ${userName}
                        </div>
                    </td>
                    <td>${rank.hours.toFixed(1)}h</td>
                    <td>${rank.sessions}</td>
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
    if (!currentGroup) {
        document.getElementById('challengesList').innerHTML = 
            '<p style="color: var(--gray); text-align: center; padding: 40px;">Join a group to view challenges</p>';
        return;
    }
    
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
    if (!currentGroup) {
        alert('You must join a group to create challenges');
        return;
    }
    
    // Set default end date to 7 days from now
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 7);
    document.getElementById('challengeEndDate').value = endDate.toISOString().split('T')[0];
    
    document.getElementById('createChallengeModal').classList.add('active');
}

async function createChallenge(event) {
    event.preventDefault();
    
    if (!currentGroup) {
        alert('You must join a group to create challenges');
        return;
    }
    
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
    if (!currentUser) return;
    
    try {
        // Get user stats
        const { data: sessions } = await supabaseClient
            .from('study_sessions')
            .select('duration_seconds')
            .eq('user_id', currentUser.id);
        
        let totalSeconds = 0;
        let totalSessions = 0;
        
        if (sessions && sessions.length > 0) {
            totalSessions = sessions.length;
            totalSeconds = sessions.reduce((sum, s) => sum + s.duration_seconds, 0);
        }
        
        const totalHours = (totalSeconds / 3600).toFixed(1);
        const avgSession = totalSessions > 0 ? Math.round((totalSeconds / totalSessions) / 60) : 0;
        
        document.getElementById('profileTotalTime').textContent = `${totalHours}h`;
        document.getElementById('profileTotalSessions').textContent = totalSessions;
        document.getElementById('profileAvgSession').textContent = `${avgSession}m`;
        
        // Generate monthly report
        await generateMonthlyReport();
        
    } catch (error) {
        console.error('Error loading profile:', error);
    }
}

async function generateMonthlyReport() {
    if (!currentUser) return;
    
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
                    <div class="number">${(totalMinutes / 60).toFixed(1)}h</div>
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

// Manage Group Functions (Owner Only)
async function loadManageGroup() {
    if (userRole !== 'owner') {
        document.getElementById('ownerControls').style.display = 'none';
        document.getElementById('noGroupMessage').style.display = 'block';
        return;
    }
    
    if (!currentGroup) {
        document.getElementById('ownerControls').style.display = 'none';
        document.getElementById('noGroupMessage').style.display = 'block';
        return;
    }
    
    document.getElementById('ownerControls').style.display = 'block';
    document.getElementById('noGroupMessage').style.display = 'none';
    
    // Load members
    await loadMembersList();
    
    // Load existing invite codes
    await loadInviteCodes();
}

async function loadMembersList() {
    try {
        const { data: members, error } = await supabaseClient
            .from('group_members')
            .select('user_id, role, joined_at')
            .eq('group_id', currentGroup.id)
            .order('joined_at', { ascending: true });
        
        if (error) throw error;
        
        document.getElementById('memberCount').textContent = members?.length || 0;
        
        const membersListEl = document.getElementById('membersList');
        
        if (!members || members.length === 0) {
            membersListEl.innerHTML = '<p style="color: var(--gray);">No members yet</p>';
            return;
        }
        
        membersListEl.innerHTML = members.map(member => {
            const isOwner = member.role === 'owner';
            return `
                <div style="display: flex; justify-content: space-between; align-items: center; padding: 10px; background: var(--light); border-radius: 8px; margin-bottom: 8px;">
                    <div>
                        <strong>${isOwner ? '👑 ' : ''}Member</strong>
                        <span style="color: var(--gray); font-size: 0.85em; margin-left: 10px;">
                            Joined ${new Date(member.joined_at).toLocaleDateString()}
                        </span>
                    </div>
                    <span style="padding: 4px 12px; border-radius: 20px; font-size: 0.85em; font-weight: 600; ${isOwner ? 'background: linear-gradient(135deg, #fbbf24, #f59e0b); color: white;' : 'background: var(--border); color: var(--gray);'}">
                        ${member.role.toUpperCase()}
                    </span>
                </div>
            `;
        }).join('');
        
    } catch (error) {
        console.error('Error loading members:', error);
    }
}

async function loadInviteCodes() {
    try {
        const { data: codes, error } = await supabaseClient
            .from('invitations')
            .select('*')
            .eq('group_id', currentGroup.id)
            .order('created_at', { ascending: false });
        
        if (error) throw error;
        
        const codesEl = document.getElementById('generatedCodes');
        
        if (!codes || codes.length === 0) {
            codesEl.innerHTML = '<p style="color: var(--gray);">No invitation codes generated yet</p>';
            return;
        }
        
        codesEl.innerHTML = codes.map(code => {
            const isExpired = new Date(code.expires_at) < new Date();
            const isUsedUp = code.uses >= code.max_uses;
            const isActive = !isExpired && !isUsedUp;
            
            return `
                <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px; background: ${isActive ? '#d1fae5' : '#fee2e2'}; border-radius: 8px; margin-bottom: 8px;">
                    <div>
                        <strong style="font-family: monospace; font-size: 1.1em;">${code.invite_code}</strong>
                        <div style="font-size: 0.85em; color: var(--gray); margin-top: 4px;">
                            Uses: ${code.uses}/${code.max_uses} | 
                            Expires: ${new Date(code.expires_at).toLocaleDateString()}
                        </div>
                    </div>
                    <span style="padding: 4px 12px; border-radius: 20px; font-size: 0.85em; font-weight: 600; background: ${isActive ? 'var(--success)' : 'var(--danger)'}; color: white;">
                        ${isActive ? 'ACTIVE' : 'EXPIRED'}
                    </span>
                </div>
            `;
        }).join('');
        
    } catch (error) {
        console.error('Error loading invite codes:', error);
    }
}

async function generateInviteCode() {
    if (!currentGroup || userRole !== 'owner') {
        alert('Only group owners can generate invite codes');
        return;
    }
    
    try {
        const { data: code, error } = await supabaseClient.rpc('generate_invite_code', {
            p_group_id: currentGroup.id
        });
        
        if (error) throw error;
        
        alert(`Invitation code generated: ${code}\n\nShare this code with people you want to invite to your group.`);
        
        // Reload codes list
        await loadInviteCodes();
        
    } catch (error) {
        alert('Failed to generate invite code: ' + error.message);
    }
}

// Realtime Subscriptions
function setupRealtimeSubscriptions() {
    if (!currentGroup) return;
    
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

// Utility Functions
function formatTime(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
