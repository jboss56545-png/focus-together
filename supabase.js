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

// Initialize
async function init() {
    try {
        const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
        supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        
        // Check if user already exists (auto-login)
        const savedUser = localStorage.getItem('studyUser');
        if (savedUser) {
            userProfile = JSON.parse(savedUser);
            showApp();
            await loadGroup();
        }
    } catch (error) {
        console.error('Failed to initialize:', error);
    }
}

// Handle Name Submit (Simple - No Password)
function handleNameSubmit(event) {
    event.preventDefault();
    
    const name = document.getElementById('userName').value.trim();
    const subject = document.getElementById('userSubject').value.trim();
    const goalHours = parseInt(document.getElementById('userGoal').value);
    
    // Create simple user profile
    userProfile = {
        id: 'user_' + Date.now(),
        name: name,
        subject: subject,
        dailyGoalHours: goalHours,
        dailyGoalQuestions: subject.includes('NEET') ? 100 : 5,
        joinedAt: new Date().toISOString()
    };
    
    // Save to localStorage (auto-login)
    localStorage.setItem('studyUser', JSON.stringify(userProfile));
    
    showApp();
}

function showApp() {
    document.getElementById('nameEntry').style.display = 'none';
    document.getElementById('appContainer').style.display = 'block';
    
    // Update UI
    const initials = userProfile.name.split(' ').map(n => n[0]).join('').toUpperCase();
    document.getElementById('userNameDisplay').textContent = userProfile.name;
    document.getElementById('userAvatar').textContent = initials;
    
    // Load data
    loadGroup();
}

function resetUser() {
    if (confirm('Are you sure you want to reset? All local data will be cleared.')) {
        localStorage.removeItem('studyUser');
        location.reload();
    }
}

// Group Functions
async function loadGroup() {
    const savedGroup = localStorage.getItem('studyGroup');
    if (savedGroup) {
        currentGroup = JSON.parse(savedGroup);
        await loadMembers();
    }
}

function showCreateGroupModal() {
    document.getElementById('createGroupModal').classList.add('active');
}

function showJoinGroupModal() {
    document.getElementById('joinGroupModal').classList.add('active');
}

function showEditTargetsModal() {
    document.getElementById('targetHours').value = userProfile.dailyGoalHours;
    document.getElementById('targetQuestions').value = userProfile.dailyGoalQuestions;
    document.getElementById('editTargetsModal').classList.add('active');
}

async function createGroup(event) {
    event.preventDefault();
    
    const name = document.getElementById('groupName').value;
    const description = document.getElementById('groupDescription').value;
    
    // Generate simple group code
    const groupCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    
    currentGroup = {
        id: 'group_' + Date.now(),
        name: name,
        description: description,
        code: groupCode,
        createdBy: userProfile.id,
        createdAt: new Date().toISOString()
    };
    
    // Save group
    localStorage.setItem('studyGroup', JSON.stringify(currentGroup));
    
    // Add creator as first member
    saveMemberToStorage(userProfile.id, userProfile);
    
    closeModal('createGroupModal');
    alert(`Group created! Share this code with friends: ${groupCode}`);
    await loadMembers();
}

async function joinGroup(event) {
    event.preventDefault();
    
    const code = document.getElementById('groupCode').value.trim().toUpperCase();
    
    // In a real app, you'd fetch from Supabase
    // For now, simulate joining
    alert('In production, this would verify the code with Supabase and join the group!');
    closeModal('joinGroupModal');
}

async function updateTargets(event) {
    event.preventDefault();
    
    userProfile.dailyGoalHours = parseInt(document.getElementById('targetHours').value);
    userProfile.dailyGoalQuestions = parseInt(document.getElementById('targetQuestions').value);
    
    localStorage.setItem('studyUser', JSON.stringify(userProfile));
    
    closeModal('editTargetsModal');
    alert('Targets updated! ✨');
    loadGoals();
}

// Members Functions
function saveMemberToStorage(userId, profile) {
    const members = JSON.parse(localStorage.getItem('groupMembers') || '{}');
    members[userId] = profile;
    localStorage.setItem('groupMembers', JSON.stringify(members));
}

async function loadMembers() {
    if (!currentGroup) return;
    
    const members = JSON.parse(localStorage.getItem('groupMembers') || '{}');
    const grid = document.getElementById('membersGrid');
    grid.innerHTML = '';
    
    // Add current user if not in members
    if (!members[userProfile.id]) {
        saveMemberToStorage(userProfile.id, userProfile);
        members[userProfile.id] = userProfile;
    }
    
    Object.values(members).forEach(member => {
        const card = createMemberCard(member, member.id === userProfile.id);
        grid.appendChild(card);
        
        // Initialize study data
        studyData[member.id] = {
            studyHours: 0,
            questions: 0,
            lectures: 0,
            isStudying: false,
            startTime: null
        };
    });
    
    loadGoals();
    loadLeaderboard();
}

function createMemberCard(profile, isCurrentUser) {
    const card = document.createElement('div');
    card.className = 'member-card';
    
    const initials = profile.name.split(' ').map(n => n[0]).join('').toUpperCase();
    const status = studyData[profile.id]?.isStudying ? 'studying' : 'resting';
    const statusText = studyData[profile.id]?.isStudying ? '📚 Studying' : '💤 Resting';
    const statusClass = studyData[profile.id]?.isStudying ? 'status-studying' : 'status-resting';
    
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
                    <button class="timer-btn start" onclick="startTimer('${profile.id}')">
                        ▶ Start
                    </button>
                    <button class="timer-btn pause hidden" onclick="pauseTimer('${profile.id}')">
                        ⏸ Pause
                    </button>
                    <button class="timer-btn stop hidden" onclick="stopTimer('${profile.id}')">
                        ⏹ Stop
                    </button>
                ` : '<p style="color: var(--gray); font-size: 0.9em;">View only</p>'}
            </div>
        </div>
        
        <div class="progress-section">
            <h4>📚 Today's Progress</h4>
            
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
                <span class="stat-label">Questions</span>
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
    
    const timerDisplay = document.getElementById(`timer-${userId}`);
    const controls = timerDisplay.parentElement;
    
    controls.querySelector('.start').classList.add('hidden');
    controls.querySelector('.pause').classList.remove('hidden');
    controls.querySelector('.stop').classList.remove('hidden');
    
    const card = timerDisplay.closest('.member-card');
    const statusBadge = card.querySelector('.status-badge');
    statusBadge.textContent = '📚 Studying';
    statusBadge.className = 'status-badge status-studying';
    
    timerIntervals[userId] = setInterval(() => {
        const elapsed = Math.floor((Date.now() - studyData[userId].startTime) / 1000);
        timerDisplay.textContent = formatTime(elapsed);
    }, 1000);
}

function pauseTimer(userId) {
    if (!studyData[userId]) return;
    
    clearInterval(timerIntervals[userId]);
    studyData[userId].isStudying = false;
    
    const timerDisplay = document.getElementById(`timer-${userId}`);
    const controls = timerDisplay.parentElement;
    
    controls.querySelector('.start').classList.remove('hidden');
    controls.querySelector('.start').innerHTML = '▶ Resume';
    controls.querySelector('.pause').classList.add('hidden');
    
    const card = timerDisplay.closest('.member-card');
    const statusBadge = card.querySelector('.status-badge');
    statusBadge.textContent = '💤 Resting';
    statusBadge.className = 'status-badge status-resting';
}

function stopTimer(userId) {
    if (!studyData[userId]) return;
    
    clearInterval(timerIntervals[userId]);
    
    const elapsed = Math.floor((Date.now() - studyData[userId].startTime) / 1000);
    const hours = elapsed / 3600;
    
    studyData[userId].studyHours += hours;
    updateStatDisplay(userId, 'studyHours');
    
    studyData[userId].isStudying = false;
    studyData[userId].startTime = null;
    
    const timerDisplay = document.getElementById(`timer-${userId}`);
    const controls = timerDisplay.parentElement;
    
    timerDisplay.textContent = '00:00:00';
    controls.querySelector('.start').classList.remove('hidden');
    controls.querySelector('.start').innerHTML = '▶ Start';
    controls.querySelector('.pause').classList.add('hidden');
    controls.querySelector('.stop').classList.add('hidden');
    
    const card = timerDisplay.closest('.member-card');
    const statusBadge = card.querySelector('.status-badge');
    statusBadge.textContent = '💤 Resting';
    statusBadge.className = 'status-badge status-resting';
}

function adjustStat(userId, stat, amount) {
    if (!studyData[userId]) return;
    
    studyData[userId][stat] = Math.max(0, studyData[userId][stat] + amount);
    updateStatDisplay(userId, stat);
    loadGoals();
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

// Goals
function loadGoals() {
    if (!currentGroup) return;
    
    const members = JSON.parse(localStorage.getItem('groupMembers') || '{}');
    const goalsContainer = document.getElementById('goalsProgress');
    goalsContainer.innerHTML = '';
    
    Object.values(members).forEach(member => {
        const currentHours = studyData[member.id]?.studyHours || 0;
        const goalHours = member.dailyGoalHours || 6;
        const percentage = Math.min((currentHours / goalHours) * 100, 100);
        
        const goalDiv = document.createElement('div');
        goalDiv.className = 'goal-progress';
        goalDiv.innerHTML = `
            <div class="goal-header">
                <span><strong>${member.name}'s Goal</strong> (${goalHours}h)</span>
                <span>${Math.round(percentage)}%</span>
            </div>
            <div class="progress-bar">
                <div class="progress-fill" style="width: ${percentage}%"></div>
            </div>
        `;
        
        goalsContainer.appendChild(goalDiv);
    });
}

// Leaderboard
function loadLeaderboard() {
    if (!currentGroup) return;
    
    const members = JSON.parse(localStorage.getItem('groupMembers') || '{}');
    const sorted = Object.values(members).sort((a, b) => {
        const hoursA = studyData[a.id]?.studyHours || 0;
        const hoursB = studyData[b.id]?.studyHours || 0;
        return hoursB - hoursA;
    });
    
    const leaderboardContainer = document.getElementById('leaderboardList');
    leaderboardContainer.innerHTML = '';
    
    if (sorted.length === 0) {
        leaderboardContainer.innerHTML = '<p style="text-align: center; color: var(--gray);">Start studying!</p>';
        return;
    }
    
    sorted.forEach((member, index) => {
        const hours = studyData[member.id]?.studyHours || 0;
        const questions = studyData[member.id]?.questions || 0;
        
        const item = document.createElement('div');
        item.className = 'leaderboard-item';
        
        let rankIcon = '🥉';
        if (index === 0) rankIcon = '👑';
        else if (index === 1) rankIcon = '🥈';
        
        item.innerHTML = `
            <div class="rank">${rankIcon}</div>
            <div style="flex: 1;">
                <strong>${member.name}</strong> (${member.subject})
                <div style="color: var(--gray); font-size: 0.85em;">
                    ${hours.toFixed(1)} hrs • ${questions} Qs
                </div>
            </div>
        `;
        
        leaderboardContainer.appendChild(item);
    });
}

// Messages
function sendMessage() {
    const input = document.getElementById('messageInput');
    const content = input.value.trim();
    
    if (!content) return;
    
    const messages = JSON.parse(localStorage.getItem('messages') || '[]');
    messages.unshift({
        author: userProfile.name,
        content: content,
        time: new Date().toISOString()
    });
    
    localStorage.setItem('messages', JSON.stringify(messages.slice(0, 20)));
    input.value = '';
    loadMessages();
}

function loadMessages() {
    const messages = JSON.parse(localStorage.getItem('messages') || '[]');
    const messageList = document.getElementById('messageList');
    messageList.innerHTML = '';
    
    messages.forEach(msg => {
        const item = document.createElement('div');
        item.className = 'message-item';
        item.innerHTML = `
            <div class="message-author">${msg.author}</div>
            <div>${msg.content}</div>
            <div style="font-size: 0.75em; color: var(--gray); margin-top: 3px;">
                ${new Date(msg.time).toLocaleTimeString()}
            </div>
        `;
        messageList.appendChild(item);
    });
}

// Motivation
function getRandomQuote() {
    const randomIndex = Math.floor(Math.random() * quotes.length);
    document.getElementById('dailyQuote').textContent = `"${quotes[randomIndex]}"`;
}

function saveQuote() {
    const quote = document.getElementById('dailyQuote').textContent;
    alert('Quote saved: ' + quote);
}

// Utility
function formatTime(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
}

window.onclick = function(event) {
    if (event.target.classList.contains('modal')) {
        event.target.classList.remove('active');
    }
}

// PWA Install
let deferredPrompt;

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById('installBtn').classList.add('show');
});

async function installApp() {
    if (deferredPrompt) {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
            document.getElementById('installBtn').classList.remove('show');
        }
        deferredPrompt = null;
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', init);
