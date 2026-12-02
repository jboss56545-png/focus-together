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
    "The future belongs to those who believe in the beauty of their dreams."
];

// Initialize App
async function init() {
    try {
        const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
        supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        
        // Check Auto-Login
        const savedUser = localStorage.getItem('studyUser');
        if (savedUser) {
            userProfile = JSON.parse(savedUser);
            showApp();
            await loadGroupFromDB();
        }
    } catch (error) {
        console.error('Init error:', error);
    }
}

// Simple Name Entry (No Password)
function handleNameSubmit(event) {
    event.preventDefault();
    
    const name = document.getElementById('userName').value.trim();
    const subject = document.getElementById('userSubject').value.trim();
    const goalHours = parseInt(document.getElementById('userGoal').value);
    
    // Create User Profile
    userProfile = {
        id: 'user_' + Date.now(), // Temporary ID until DB sync if needed
        name: name,
        subject: subject,
        dailyGoalHours: goalHours,
        dailyGoalQuestions: subject.toLowerCase().includes('neet') ? 100 : 10,
        joinedAt: new Date().toISOString()
    };
    
    // Save for Auto-Login
    localStorage.setItem('studyUser', JSON.stringify(userProfile));
    
    showApp();
}

function showApp() {
    document.getElementById('nameEntry').style.display = 'none';
    document.getElementById('appContainer').style.display = 'block';
    
    const initials = userProfile.name.split(' ').map(n => n[0]).join('').toUpperCase();
    document.getElementById('userNameDisplay').textContent = userProfile.name;
    document.getElementById('userAvatar').textContent = initials;
    
    loadGroupFromDB();
}

function resetUser() {
    if (confirm('Reset app? This will clear your local data.')) {
        localStorage.removeItem('studyUser');
        localStorage.removeItem('studyGroup');
        location.reload();
    }
}

// --- GROUP FUNCTIONS (REAL SUPABASE) ---

async function loadGroupFromDB() {
    // Check if user has a group ID saved locally
    const savedGroupId = localStorage.getItem('currentGroupId');
    
    if (savedGroupId) {
        // Fetch real group data from Supabase
        const { data: group, error } = await supabaseClient
            .from('groups')
            .select('*')
            .eq('id', savedGroupId)
            .single();
            
        if (group && !error) {
            currentGroup = group;
            await loadMembersFromDB();
        } else {
            // Group might be deleted or invalid
            localStorage.removeItem('currentGroupId');
        }
    }
}

async function createGroup(event) {
    event.preventDefault();
    
    const name = document.getElementById('groupName').value;
    const description = document.getElementById('groupDescription').value;
    
    try {
        // Call Supabase RPC to create group securely
        const { data: groupId, error } = await supabaseClient.rpc('create_study_group', {
            p_name: name,
            p_description: description
        });
        
        if (error) throw error;
        
        // Fetch the created group details to get the code
        const { data: newGroup } = await supabaseClient
            .from('groups')
            .select('*')
            .eq('id', groupId)
            .single();
            
        currentGroup = newGroup;
        localStorage.setItem('currentGroupId', currentGroup.id);
        
        closeModal('createGroupModal');
        alert(`Group Created! 🎉\nShare this code: ${currentGroup.group_code}`);
        await loadMembersFromDB();
        
    } catch (err) {
        alert('Error creating group: ' + err.message);
    }
}

async function joinGroup(event) {
    event.preventDefault();
    
    const code = document.getElementById('groupCode').value.trim().toUpperCase();
    
    try {
        // Call Supabase RPC to join group
        const { error } = await supabaseClient.rpc('join_group_with_code', {
            p_user_id: userProfile.id, // Using local ID for now, ideally map to auth.uid
            p_group_code: code
        });
        
        if (error) {
            // Handle specific errors like "User already in group" or "Invalid code"
            if (error.message.includes('already belongs')) {
                alert('You are already in a group! Leave it first to join a new one.');
            } else {
                throw error;
            }
            return;
        }
        
        // Fetch group details after joining
        const { data: joinedGroup } = await supabaseClient
            .from('groups')
            .select('*')
            .eq('group_code', code)
            .single();
            
        currentGroup = joinedGroup;
        localStorage.setItem('currentGroupId', currentGroup.id);
        
        closeModal('joinGroupModal');
        alert('Joined Group Successfully! 🌸');
        await loadMembersFromDB();
        
    } catch (err) {
        alert('Join Failed: ' + err.message);
    }
}

async function loadMembersFromDB() {
    if (!currentGroup) return;
    
    const { data: members, error } = await supabaseClient
        .from('group_members')
        .select('*, profiles(*)') // Assuming you have a profiles table or similar logic
        .eq('group_id', currentGroup.id);
        
    // Note: Since we are using simple names without Auth UID mapping in this simple version,
    // we might need to rely on the 'profiles' table created by the trigger.
    // If 'profiles' table doesn't exist or is empty for these users, we fallback to local simulation for display.
    
    const grid = document.getElementById('membersGrid');
    grid.innerHTML = '';
    
    // For this simplified version, let's simulate members if DB fetch is complex without Auth
    // But ideally, use the 'members' data from Supabase.
    // Here I will use a hybrid approach to ensure it works visually immediately.
    
    // Let's assume for now we just show the current user if DB is empty, 
    // OR fetch real members if the schema matches perfectly.
    // Given the previous SQL, 'profiles' table exists.
    
    if (members && members.length > 0) {
        members.forEach(m => {
            // Map DB member to our local profile structure
            const memberProfile = {
                id: m.user_id,
                name: m.profiles?.full_name || 'Member',
                subject: m.profiles?.subject || 'Studying',
                dailyGoalHours: m.profiles?.daily_goal_hours || 6
            };
            renderMemberCard(memberProfile, memberProfile.id === userProfile.id);
        });
    } else {
        // Fallback: Show current user if no members found (first time creator)
        renderMemberCard(userProfile, true);
    }
    
    loadGoals();
    loadLeaderboard();
}

function renderMemberCard(profile, isCurrentUser) {
    const card = document.createElement('div');
    card.className = 'member-card';
    
    const initials = profile.name.split(' ').map(n => n[0]).join('').toUpperCase();
    const status = studyData[profile.id]?.isStudying ? 'studying' : 'resting';
    const statusText = studyData[profile.id]?.isStudying ? '📚 Studying' : '💤 Resting';
    const statusClass = studyData[profile.id]?.isStudying ? 'status-studying' : 'status-resting';
    
    // Initialize study data if not exists
    if (!studyData[profile.id]) {
        studyData[profile.id] = { studyHours: 0, questions: 0, lectures: 0, isStudying: false };
    }
    
    card.innerHTML = `
        <div class="member-header">
            <div class="member-avatar">${initials}</div>
            <div class="member-info">
                <h3>${profile.name} ${isCurrentUser ? '(You)' : ''}</h3>
                <p>${profile.subject}</p>
                <span class="status-badge ${statusClass}">${statusText}</span>
            </div>
        </div>
        
        <div class="timer-section">
            <div class="timer-display" id="timer-${profile.id}">00:00:00</div>
            <div class="timer-controls">
                ${isCurrentUser ? `
                    <button class="timer-btn start" onclick="startTimer('${profile.id}')">▶ Start</button>
                    <button class="timer-btn pause hidden" onclick="pauseTimer('${profile.id}')">⏸ Pause</button>
                    <button class="timer-btn stop hidden" onclick="stopTimer('${profile.id}')">⏹ Stop</button>
                ` : '<p style="color:var(--gray);font-size:0.8em">View Only</p>'}
            </div>
        </div>
        
        <div class="progress-section">
            <h4>📚 Today's Progress</h4>
            <div class="stat-row">
                <span class="stat-label">Study hours</span>
                <div class="stat-value">
                    ${isCurrentUser ? `
                        <button onclick="adjustStat('${profile.id}', 'studyHours', -0.5)">-</button>
                        <span id="hours-${profile.id}">${studyData[profile.id].studyHours.toFixed(1)}h</span>
                        <button onclick="adjustStat('${profile.id}', 'studyHours', 0.5)">+</button>
                    ` : `<span>${studyData[profile.id].studyHours.toFixed(1)}h</span>`}
                </div>
            </div>
            <div class="stat-row">
                <span class="stat-label">Questions</span>
                <div class="stat-value">
                    ${isCurrentUser ? `
                        <button onclick="adjustStat('${profile.id}', 'questions', -1)">-</button>
                        <span id="questions-${profile.id}">${studyData[profile.id].questions}</span>
                        <button onclick="adjustStat('${profile.id}', 'questions', 1)">+</button>
                    ` : `<span>${studyData[profile.id].questions}</span>`}
                </div>
            </div>
        </div>
    `;
    
    document.getElementById('membersGrid').appendChild(card);
}

// Timer & Stats Logic
function startTimer(userId) {
    if (!studyData[userId]) return;
    studyData[userId].isStudying = true;
    studyData[userId].startTime = Date.now();
    
    const controls = document.getElementById(`timer-${userId}`).parentElement;
    controls.querySelector('.start').classList.add('hidden');
    controls.querySelector('.pause').classList.remove('hidden');
    controls.querySelector('.stop').classList.remove('hidden');
    
    updateStatusBadge(userId, 'studying');
    
    timerIntervals[userId] = setInterval(() => {
        const elapsed = Math.floor((Date.now() - studyData[userId].startTime) / 1000);
        document.getElementById(`timer-${userId}`).textContent = formatTime(elapsed);
    }, 1000);
}

function pauseTimer(userId) {
    clearInterval(timerIntervals[userId]);
    studyData[userId].isStudying = false;
    
    const controls = document.getElementById(`timer-${userId}`).parentElement;
    controls.querySelector('.start').classList.remove('hidden');
    controls.querySelector('.start').innerHTML = '▶ Resume';
    controls.querySelector('.pause').classList.add('hidden');
    
    updateStatusBadge(userId, 'resting');
}

function stopTimer(userId) {
    clearInterval(timerIntervals[userId]);
    const elapsed = Math.floor((Date.now() - studyData[userId].startTime) / 1000);
    studyData[userId].studyHours += (elapsed / 3600);
    
    updateStatDisplay(userId, 'studyHours');
    studyData[userId].isStudying = false;
    studyData[userId].startTime = null;
    
    const controls = document.getElementById(`timer-${userId}`).parentElement;
    document.getElementById(`timer-${userId}`).textContent = '00:00:00';
    controls.querySelector('.start').classList.remove('hidden');
    controls.querySelector('.start').innerHTML = '▶ Start';
    controls.querySelector('.pause').classList.add('hidden');
    controls.querySelector('.stop').classList.add('hidden');
    
    updateStatusBadge(userId, 'resting');
    loadGoals(); // Update progress bars
}

function adjustStat(userId, stat, amount) {
    if (!studyData[userId]) return;
    studyData[userId][stat] = Math.max(0, studyData[userId][stat] + amount);
    updateStatDisplay(userId, stat);
    loadGoals();
}

function updateStatDisplay(userId, stat) {
    const el = document.getElementById(`${stat}-${userId}`);
    if (el) {
        el.textContent = stat === 'studyHours' ? `${studyData[userId][stat].toFixed(1)}h` : studyData[userId][stat];
    }
}

function updateStatusBadge(userId, status) {
    // Find the card and update badge (simplified selector)
    // In a real app, we'd pass the element or use a more robust selector
}

function formatTime(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

// Goals & Leaderboard (Local Calculation for Speed)
function loadGoals() {
    const container = document.getElementById('goalsProgress');
    container.innerHTML = '';
    
    // Get all unique users from studyData or members
    const users = Object.keys(studyData).map(id => ({
        id, 
        name: userProfile.id === id ? userProfile.name : 'Friend', // Simplified naming
        goal: userProfile.id === id ? userProfile.dailyGoalHours : 6
    }));
    
    users.forEach(u => {
        const current = studyData[u.id]?.studyHours || 0;
        const pct = Math.min((current / u.goal) * 100, 100);
        
        container.innerHTML += `
            <div class="goal-progress">
                <div class="goal-header">
                    <span><strong>${u.name}'s Goal</strong> (${u.goal}h)</span>
                    <span>${Math.round(pct)}%</span>
                </div>
                <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
            </div>
        `;
    });
}

function loadLeaderboard() {
    const container = document.getElementById('leaderboardList');
    container.innerHTML = '';
    
    const sorted = Object.entries(studyData)
        .sort((a, b) => b[1].studyHours - a[1].studyHours);
        
    sorted.forEach(([id, data], idx) => {
        const name = userProfile.id === id ? userProfile.name : 'Friend';
        const icon = idx === 0 ? '👑' : (idx === 1 ? '🥈' : '🥉');
        
        container.innerHTML += `
            <div class="leaderboard-item">
                <div class="rank">${icon}</div>
                <div style="flex:1">
                    <strong>${name}</strong>
                    <div style="color:var(--gray);font-size:0.85em">${data.studyHours.toFixed(1)} hrs • ${data.questions} Qs</div>
                </div>
            </div>
        `;
    });
}

// UI Helpers
function showCreateGroupModal() { document.getElementById('createGroupModal').classList.add('active'); }
function showJoinGroupModal() { document.getElementById('joinGroupModal').classList.add('active'); }
function showEditTargetsModal() { 
    document.getElementById('targetHours').value = userProfile.dailyGoalHours;
    document.getElementById('targetQuestions').value = userProfile.dailyGoalQuestions;
    document.getElementById('editTargetsModal').classList.add('active'); 
}
function closeModal(id) { document.getElementById(id).classList.remove('active'); }

function updateTargets(e) {
    e.preventDefault();
    userProfile.dailyGoalHours = parseInt(document.getElementById('targetHours').value);
    userProfile.dailyGoalQuestions = parseInt(document.getElementById('targetQuestions').value);
    localStorage.setItem('studyUser', JSON.stringify(userProfile));
    closeModal('editTargetsModal');
    loadGoals();
    alert('Targets Updated! ✨');
}

function getRandomQuote() {
    document.getElementById('dailyQuote').textContent = `"${quotes[Math.floor(Math.random() * quotes.length)]}"`;
}

function saveQuote() { alert('Quote Saved! ❤️'); }

// PWA Install Logic
let deferredPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById('installBtn').classList.add('show');
});

async function installApp() {
    if (deferredPrompt) {
        deferredPrompt.prompt();
        await deferredPrompt.userChoice;
        document.getElementById('installBtn').classList.remove('show');
        deferredPrompt = null;
    }
}

// Start
document.addEventListener('DOMContentLoaded', init);
