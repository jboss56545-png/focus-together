// Supabase Configuration
const SUPABASE_URL = 'https://krpmhpvixpvnzaspmdrr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_M6v9Jzh0bWOtqmD8lEX7ng_aFQU4bME';

// Initialize Supabase client
let supabaseClient = null;
let currentUser = null;
let currentGroup = null;
let userProfile = null;
let timerIntervals = {};
let studyData = {};

// Motivational quotes
const quotes = [
    "Your dreams deserve your discipline.",
    "No matter how difficult the journey gets, keep going. Your dreams are waiting for you.",
    "Success is the sum of small efforts repeated day in and day out.",
    "Believe you can and you're halfway there.",
    "The future belongs to those who believe in the beauty of their dreams.",
    "Don't watch the clock; do what it does. Keep going.",
    "You are never too old to set another goal or to dream a new dream.",
    "The only way to do great work is to love what you do.",
    "Success is not final, failure is not fatal: it is the courage to continue that counts.",
    "The expert in anything was once a beginner."
];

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
    const subject = document.getElementById('regSubject').value;
    const goalHours = parseInt(document.getElementById('regGoalHours').value);
    
    try {
        // Create user account
        const { data: authData, error: authError } = await supabaseClient.auth.signUp({
            email,
            password,
            options: {
                data: {
                    full_name: name,
                    subject: subject,
                    daily_goal_hours: goalHours
                }
            }
        });
        
        if (authError) throw authError;
        
        // Create profile
        const { error: profileError } = await supabaseClient
            .from('profiles')
            .insert({
                id: authData.user.id,
                full_name: name,
                email: email,
                subject: subject,
                daily_goal_hours: goalHours,
                daily_goal_questions: subject.includes('NEET') ? 100 : 5
            });
        
        if (profileError) throw profileError;
        
        showSuccess('registerSuccess', 'Account created successfully! You can now log in.');
        setTimeout(() => showLogin(), 2000);
        
    } catch (error) {
        showError('registerError', error.message || 'Registration failed. Please try again.');
    }
}

async function handleLogout() {
    try {
        await supabaseClient.auth.signOut();
        location.reload();
    } catch (error) {
        console.error('Logout error:', error);
    }
}

async function handleAuthSuccess(user) {
    currentUser = user;
    
    // Fetch user profile
    const { data: profile, error } = await supabaseClient
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();
    
    if (error) {
        console.error('Error fetching profile:', error);
        return;
    }
    
    userProfile = profile;
    
    // Fetch user's group membership
    const { data: membership } = await supabaseClient
        .from('group_members')
        .select('*, groups(*)')
        .eq('user_id', user.id)
        .single();
    
    if (membership) {
        currentGroup = membership.groups;
    }
    
    // Update UI
    updateUserInfo(user);
    
    // Show app
    document.getElementById('authContainer').style.display = 'none';
    document.getElementById('appContainer').style.display = 'block';
    
    // Load data
    await loadAllData();
}

function updateUserInfo(user) {
    const fullName = userProfile?.full_name || user.user_metadata?.full_name || user.email?.split('@')[0] || 'User';
    const initials = fullName.split(' ').map(n => n[0]).join('').toUpperCase();
    
    document.getElementById('userName').textContent = fullName;
    document.getElementById('userGroup').textContent = currentGroup ? `Group: ${currentGroup.name}` : 'No Group';
    document.getElementById('userAvatar').textContent = initials;
}

// Data Loading Functions
async function loadAllData() {
    if (currentGroup) {
        await loadMembers();
        await loadGoals();
        await loadLeaderboard();
        await loadMessages();
    } else {
        document.getElementById('membersGrid').innerHTML = 
            '<p style="text-align: center; color: var(--gray); grid-column: 1/-1;">Create or join a group to start studying together!</p>';
    }
}

async function loadMembers() {
    if (!currentGroup) return;
    
    try {
        const { data: members, error } = await supabaseClient
            .from('group_members')
            .select('*, profiles(*)')
            .eq('group_id', currentGroup.id);
        
        if (error) throw error;
        
        const grid = document.getElementById('membersGrid');
        grid.innerHTML = '';
        
        for (const member of members) {
            const profile = member.profiles;
            const card = createMemberCard(profile, member.id === currentUser.id);
            grid.appendChild(card);
            
            // Initialize study data for this user
            studyData[profile.id] = {
                studyHours: 0,
                questions: 0,
                lectures: 0,
                isStudying: false,
                startTime: null
            };
        }
        
    } catch (error) {
        console.error('Error loading members:', error);
    }
}

function createMemberCard(profile, isCurrentUser) {
    const card = document.createElement('div');
    card.className = 'member-card';
    
    const initials = profile.full_name.split(' ').map(n => n[0]).join('').toUpperCase();
    const status = studyData[profile.id]?.isStudying ? 'studying' : 'resting';
    const statusText = studyData[profile.id]?.isStudying ? '📚 Studying' : '💤 Resting';
    const statusClass = studyData[profile.id]?.isStudying ? 'status-studying' : 'status-resting';
    
    card.innerHTML = `
        <div class="member-header">
            <div class="member-avatar">${initials}</div>
            <div class="member-info">
                <h3>${profile.full_name} ${isCurrentUser ? '(You)' : ''}</h3>
                <p>${profile.subject}</p>
                <span class="status-badge ${statusClass}">${statusText}</span>
            </div>
        </div>
        
        <div class="timer-section">
            <div class="timer-display" id="timer-${profile.id}">00:00:00</div>
            <div class="timer-controls">
                ${isCurrentUser ? `
                    <button class="timer-btn start" onclick="startTimer('${profile.id}')">
                        <i class="fas fa-play"></i> Start
                    </button>
                    <button class="timer-btn pause hidden" onclick="pauseTimer('${profile.id}')">
                        <i class="fas fa-pause"></i> Pause
                    </button>
                    <button class="timer-btn stop hidden" onclick="stopTimer('${profile.id}')">
                        <i class="fas fa-stop"></i> Stop
                    </button>
                ` : '<p style="color: var(--gray);">View only</p>'}
            </div>
        </div>
        
        <div class="progress-section">
            <h4>📚 Today's Study Progress</h4>
            
            <div class="stat-row">
                <span class="stat-label">Study hours</span>
                <div class="stat-value">
                    ${isCurrentUser ? `
                        <button onclick="adjustStat('${profile.id}', 'studyHours', -0.5)">-</button>
                        <span id="hours-${profile.id}">0.0h</span>
                        <button onclick="adjustStat('${profile.id}', 'studyHours', 0.5)">+</button>
                    ` : `<span>${studyData[profile.id]?.studyHours.toFixed(1) || 0}h</span>`}
                </div>
            </div>
            
            <div class="stat-row">
                <span class="stat-label">Questions / Topics</span>
                <div class="stat-value">
                    ${isCurrentUser ? `
                        <button onclick="adjustStat('${profile.id}', 'questions', -1)">-</button>
                        <span id="questions-${profile.id}">0</span>
                        <button onclick="adjustStat('${profile.id}', 'questions', 1)">+</button>
                    ` : `<span>${studyData[profile.id]?.questions || 0}</span>`}
                </div>
            </div>
            
            <div class="stat-row">
                <span class="stat-label">Lectures</span>
                <div class="stat-value">
                    ${isCurrentUser ? `
                        <button onclick="adjustStat('${profile.id}', 'lectures', -1)">-</button>
                        <span id="lectures-${profile.id}">0</span>
                        <button onclick="adjustStat('${profile.id}', 'lectures', 1)">+</button>
                    ` : `<span>${studyData[profile.id]?.lectures || 0}</span>`}
                </div>
            </div>
        </div>
    `;
    
    return card;
}

// Timer Functions
function startTimer(userId) {
    if (!studyData[userId]) return;
    
    studyData[userId].isStudying = true;
    studyData[userId].startTime = Date.now();
    
    // Update UI
    const timerDisplay = document.getElementById(`timer-${userId}`);
    const startBtn = timerDisplay.parentElement.querySelector('.start');
    const pauseBtn = timerDisplay.parentElement.querySelector('.pause');
    const stopBtn = timerDisplay.parentElement.querySelector('.stop');
    
    startBtn.classList.add('hidden');
    pauseBtn.classList.remove('hidden');
    stopBtn.classList.remove('hidden');
    
    // Update status badge
    const card = timerDisplay.closest('.member-card');
    const statusBadge = card.querySelector('.status-badge');
    statusBadge.textContent = '📚 Studying';
    statusBadge.className = 'status-badge status-studying';
    
    // Start interval
    timerIntervals[userId] = setInterval(() => {
        const elapsed = Math.floor((Date.now() - studyData[userId].startTime) / 1000);
        timerDisplay.textContent = formatTime(elapsed);
    }, 1000);
}

function pauseTimer(userId) {
    if (!studyData[userId]) return;
    
    clearInterval(timerIntervals[userId]);
    studyData[userId].isStudying = false;
    
    // Update UI
    const timerDisplay = document.getElementById(`timer-${userId}`);
    const startBtn = timerDisplay.parentElement.querySelector('.start');
    const pauseBtn = timerDisplay.parentElement.querySelector('.pause');
    
    startBtn.classList.remove('hidden');
    startBtn.innerHTML = '<i class="fas fa-play"></i> Resume';
    pauseBtn.classList.add('hidden');
    
    // Update status badge
    const card = timerDisplay.closest('.member-card');
    const statusBadge = card.querySelector('.status-badge');
    statusBadge.textContent = '💤 Resting';
    statusBadge.className = 'status-badge status-resting';
}

async function stopTimer(userId) {
    if (!studyData[userId]) return;
    
    clearInterval(timerIntervals[userId]);
    
    // Calculate elapsed time
    const elapsed = Math.floor((Date.now() - studyData[userId].startTime) / 1000);
    const hours = elapsed / 3600;
    
    // Add to study hours
    studyData[userId].studyHours += hours;
    updateStatDisplay(userId, 'studyHours');
    
    // Save to database
    if (elapsed >= 60) { // Minimum 1 minute
        await saveStudySession(elapsed);
    }
    
    // Reset timer
    studyData[userId].isStudying = false;
    studyData[userId].startTime = null;
    
    // Update UI
    const timerDisplay = document.getElementById(`timer-${userId}`);
    const startBtn = timerDisplay.parentElement.querySelector('.start');
    const pauseBtn = timerDisplay.parentElement.querySelector('.pause');
    const stopBtn = timerDisplay.parentElement.querySelector('.stop');
    
    timerDisplay.textContent = '00:00:00';
    startBtn.classList.remove('hidden');
    startBtn.innerHTML = '<i class="fas fa-play"></i> Start';
    pauseBtn.classList.add('hidden');
    stopBtn.classList.add('hidden');
    
    // Update status badge
    const card = timerDisplay.closest('.member-card');
    const statusBadge = card.querySelector('.status-badge');
    statusBadge.textContent = '💤 Resting';
    statusBadge.className = 'status-badge status-resting';
}

function adjustStat(userId, stat, amount) {
    if (!studyData[userId]) return;
    
    studyData[userId][stat] = Math.max(0, studyData[userId][stat] + amount);
    updateStatDisplay(userId, stat);
}

function updateStatDisplay(userId, stat) {
    const element = document.getElementById(`${stat}-${userId}`);
    if (element) {
        if (stat === 'studyHours') {
            element.textContent = `${studyData[userId][stat].toFixed(1)}h`;
        } else {
            element.textContent = studyData[userId][stat];
        }
    }
}

async function saveStudySession(durationSeconds) {
    if (!currentGroup) return;
    
    try {
        const { error } = await supabaseClient
            .from('study_sessions')
            .insert({
                user_id: currentUser.id,
                group_id: currentGroup.id,
                duration_seconds: durationSeconds
            });
        
        if (error) throw error;
        
    } catch (error) {
        console.error('Error saving session:', error);
    }
}

// Goals Functions
async function loadGoals() {
    if (!currentGroup) return;
    
    try {
        const { data: members } = await supabaseClient
            .from('group_members')
            .select('*, profiles(*)')
            .eq('group_id', currentGroup.id);
        
        const goalsContainer = document.getElementById('goalsProgress');
        goalsContainer.innerHTML = '';
        
        for (const member of members) {
            const profile = member.profiles;
            const currentHours = studyData[profile.id]?.studyHours || 0;
            const currentQuestions = studyData[profile.id]?.questions || 0;
            
            const goalHours = profile.daily_goal_hours || 6;
            const goalQuestions = profile.daily_goal_questions || 100;
            
            const hoursPercentage = Math.min((currentHours / goalHours) * 100, 100);
            const questionsPercentage = Math.min((currentQuestions / goalQuestions) * 100, 100);
            
            const goalDiv = document.createElement('div');
            goalDiv.className = 'goal-progress';
            goalDiv.innerHTML = `
                <div class="goal-header">
                    <span><strong>${profile.full_name}'s Goal</strong> (${goalHours}h & ${goalQuestions} Qs)</span>
                    <span>${Math.round(hoursPercentage)}%</span>
                </div>
                <div class="progress-bar">
                    <div class="progress-fill" style="width: ${hoursPercentage}%"></div>
                </div>
            `;
            
            goalsContainer.appendChild(goalDiv);
        }
        
    } catch (error) {
        console.error('Error loading goals:', error);
    }
}

// Leaderboard Functions
async function loadLeaderboard() {
    if (!currentGroup) return;
    
    try {
        const { data: sessions } = await supabaseClient
            .from('study_sessions')
            .select('user_id, duration_seconds')
            .eq('group_id', currentGroup.id)
            .gte('start_time', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
        
        const { data: members } = await supabaseClient
            .from('group_members')
            .select('*, profiles(*)')
            .eq('group_id', currentGroup.id);
        
        // Calculate stats per user
        const userStats = {};
        members.forEach(m => {
            userStats[m.user_id] = {
                name: m.profiles.full_name,
                subject: m.profiles.subject,
                hours: 0,
                questions: studyData[m.user_id]?.questions || 0
            };
        });
        
        if (sessions) {
            sessions.forEach(s => {
                if (userStats[s.user_id]) {
                    userStats[s.user_id].hours += s.duration_seconds / 3600;
                }
            });
        }
        
        // Sort by hours
        const sorted = Object.entries(userStats)
            .sort((a, b) => b[1].hours - a[1].hours);
        
        const leaderboardContainer = document.getElementById('leaderboardList');
        leaderboardContainer.innerHTML = '';
        
        if (sorted.length === 0) {
            leaderboardContainer.innerHTML = '<p style="text-align: center; color: var(--gray);">No data yet. Start studying!</p>';
            return;
        }
        
        sorted.forEach(([userId, stats], index) => {
            const item = document.createElement('div');
            item.className = 'leaderboard-item';
            
            let rankIcon = '🥉';
            if (index === 0) rankIcon = '👑';
            else if (index === 1) rankIcon = '🥈';
            
            item.innerHTML = `
                <div class="rank">${rankIcon}</div>
                <div style="flex: 1;">
                    <strong>${stats.name}</strong> (${stats.subject})
                    <div style="color: var(--gray); font-size: 0.9em;">
                        ${stats.hours.toFixed(1)} hrs • ${stats.questions} Qs
                    </div>
                </div>
            `;
            
            leaderboardContainer.appendChild(item);
        });
        
    } catch (error) {
        console.error('Error loading leaderboard:', error);
    }
}

// Messages Functions
async function loadMessages() {
    if (!currentGroup) return;
    
    try {
        const { data: messages, error } = await supabaseClient
            .from('messages')
            .select('*, profiles(full_name)')
            .eq('group_id', currentGroup.id)
            .order('created_at', { ascending: false })
            .limit(20);
        
        if (error) throw error;
        
        const messageList = document.getElementById('messageList');
        messageList.innerHTML = '';
        
        if (messages && messages.length > 0) {
            messages.forEach(msg => {
                const item = document.createElement('div');
                item.className = 'message-item';
                item.innerHTML = `
                    <div class="message-author">${msg.profiles.full_name}</div>
                    <div>${msg.content}</div>
                    <div style="font-size: 0.8em; color: var(--gray); margin-top: 5px;">
                        ${new Date(msg.created_at).toLocaleString()}
                    </div>
                `;
                messageList.appendChild(item);
            });
        }
        
    } catch (error) {
        console.error('Error loading messages:', error);
    }
}

async function sendMessage() {
    const input = document.getElementById('messageInput');
    const content = input.value.trim();
    
    if (!content || !currentGroup) return;
    
    try {
        const { error } = await supabaseClient
            .from('messages')
            .insert({
                group_id: currentGroup.id,
                user_id: currentUser.id,
                content: content
            });
        
        if (error) throw error;
        
        input.value = '';
        await loadMessages();
        
    } catch (error) {
        alert('Failed to send message: ' + error.message);
    }
}

// Group Management Functions
function showCreateGroupModal() {
    document.getElementById('createGroupModal').classList.add('active');
}

function showJoinGroupModal() {
    document.getElementById('joinGroupModal').classList.add('active');
}

async function createGroup(event) {
    event.preventDefault();
    
    const name = document.getElementById('groupName').value;
    const description = document.getElementById('groupDescription').value;
    
    try {
        const { data: groupId, error } = await supabaseClient.rpc('create_study_group', {
            p_name: name,
            p_description: description
        });
        
        if (error) throw error;
        
        // Refresh to load new group
        location.reload();
        
    } catch (error) {
        alert('Failed to create group: ' + error.message);
    }
}

async function joinGroup(event) {
    event.preventDefault();
    
    const code = document.getElementById('groupCode').value.trim().toUpperCase();
    
    try {
        const { error } = await supabaseClient.rpc('join_group_with_code', {
            p_user_id: currentUser.id,
            p_group_code: code
        });
        
        if (error) throw error;
        
        // Refresh to load new group
        location.reload();
        
    } catch (error) {
        alert('Failed to join group: ' + error.message);
    }
}

// Motivation Functions
function getRandomQuote() {
    const randomIndex = Math.floor(Math.random() * quotes.length);
    document.getElementById('dailyQuote').textContent = `"${quotes[randomIndex]}"`;
}

function saveQuote() {
    const quote = document.getElementById('dailyQuote').textContent;
    alert('Quote saved: ' + quote);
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
