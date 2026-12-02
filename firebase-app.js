// ==========================================
// 1. FIREBASE CONFIGURATION
// Apni Firebase Project Settings se yeh values copy karein
// ==========================================
const firebaseConfig = {
    apiKey: "YOUR_API_KEY_HERE",
    authDomain: "YOUR_PROJECT.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT.appspot.com",
    messagingSenderId: "SENDER_ID",
    appId: "APP_ID"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

let currentUser = null;
let currentGroupData = null;
let timerIntervals = {};

// ==========================================
// 2. AUTHENTICATION LOGIC
// ==========================================
function toggleAuthMode() {
    document.getElementById('loginForm').classList.toggle('hidden');
    document.getElementById('registerForm').classList.toggle('hidden');
}

async function handleAuth(type) {
    const email = document.getElementById(type === 'login' ? 'email' : 'regEmail').value;
    const password = document.getElementById(type === 'login' ? 'password' : 'regPassword').value;
    
    try {
        if (type === 'register') {
            const name = document.getElementById('regName').value;
            const subject = document.getElementById('regSubject').value;
            
            // Create User
            const userCred = await auth.createUserWithEmailAndPassword(email, password);
            
            // Save Profile to Firestore
            await db.collection('users').doc(userCred.user.uid).set({
                name: name,
                subject: subject,
                email: email,
                groupId: null,
                totalStudySeconds: 0,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        } else {
            await auth.signInWithEmailAndPassword(email, password);
        }
    } catch (error) {
        alert("Error: " + error.message);
    }
}

function logout() {
    auth.signOut();
    window.location.reload();
}

// Auth State Listener (Auto Login)
auth.onAuthStateChanged(async (user) => {
    if (user) {
        currentUser = user;
        document.getElementById('authSection').classList.add('hidden');
        document.getElementById('appSection').classList.remove('hidden');
        
        // Fetch User Data
        const userDoc = await db.collection('users').doc(user.uid).get();
        const userData = userDoc.data();
        
        if (userData.groupId) {
            loadGroup(userData.groupId);
        } else {
            document.getElementById('noGroupView').classList.remove('hidden');
            document.getElementById('inGroupView').classList.add('hidden');
        }
    } else {
        document.getElementById('authSection').classList.remove('hidden');
        document.getElementById('appSection').classList.add('hidden');
    }
});

// ==========================================
// 3. GROUP MANAGEMENT
// ==========================================
async function createGroup() {
    const groupName = prompt("Enter Group Name (e.g., NEET 2025 Batch):");
    if (!groupName) return;

    const groupCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    
    const groupRef = await db.collection('groups').add({
        name: groupName,
        code: groupCode,
        createdBy: currentUser.uid,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    // Update User's Group ID
    await db.collection('users').doc(currentUser.uid).update({
        groupId: groupRef.id
    });

    loadGroup(groupRef.id);
}

async function joinGroup() {
    const code = document.getElementById('joinCodeInput').value.trim().toUpperCase();
    if (!code) return alert("Please enter a code");

    // Find Group by Code
    const querySnapshot = await db.collection('groups').where('code', '==', code).get();
    
    if (querySnapshot.empty) {
        return alert("Invalid Group Code!");
    }

    const groupId = querySnapshot.docs[0].id;
    
    // Update User's Group ID
    await db.collection('users').doc(currentUser.uid).update({
        groupId: groupId
    });

    loadGroup(groupId);
}

// ==========================================
// 4. REAL-TIME GROUP SYNC
// ==========================================
function loadGroup(groupId) {
    currentGroupData = { id: groupId };
    
    // Show Group Info
    document.getElementById('noGroupView').classList.add('hidden');
    document.getElementById('inGroupView').classList.remove('hidden');
    document.getElementById('membersList').classList.remove('hidden');
    document.getElementById('leaderboardSection').classList.remove('hidden');

    // Listen to Group Details
    db.collection('groups').doc(groupId).onSnapshot(doc => {
        const data = doc.data();
        document.getElementById('groupNameDisplay').innerText = data.name;
        document.getElementById('groupCodeDisplay').innerText = data.code;
    });

    // Listen to Members in Real-Time
    db.collection('users').where('groupId', '==', groupId).onSnapshot(snapshot => {
        const membersDiv = document.getElementById('membersContainer');
        const leaderboardDiv = document.getElementById('leaderboardContainer');
        membersDiv.innerHTML = '';
        leaderboardDiv.innerHTML = '';

        let membersArray = [];

        snapshot.forEach(doc => {
            const user = doc.data();
            user.id = doc.id;
            membersArray.push(user);
            
            // Render Member Card
            const isMe = user.id === currentUser.uid;
            const statusClass = user.isStudying ? 'status-studying' : 'status-resting';
            const statusText = user.isStudying ? '📚 Studying' : '💤 Resting';
            
            membersDiv.innerHTML += `
                <div class="member-row">
                    <div>
                        <strong>${user.name}</strong> ${isMe ? '(You)' : ''}<br>
                        <small style="color:#64748b">${user.subject}</small>
                    </div>
                    <div style="text-align:right">
                        <span class="status-badge ${statusClass}">${statusText}</span>
                        <div style="font-size:0.8em; margin-top:5px;">
                            ${(user.totalStudySeconds / 3600).toFixed(1)} hrs
                        </div>
                    </div>
                </div>
            `;
        });

        // Sort for Leaderboard
        membersArray.sort((a, b) => b.totalStudySeconds - a.totalStudySeconds);
        membersArray.forEach((user, index) => {
            const rankIcon = index === 0 ? '👑' : (index === 1 ? '🥈' : '🥉');
            leaderboardDiv.innerHTML += `
                <div class="member-row">
                    <span>${rankIcon} <strong>${user.name}</strong></span>
                    <span>${(user.totalStudySeconds / 3600).toFixed(1)} hrs</span>
                </div>
            `;
        });
    });

    // Start Local Timer for Current User
    startLocalTimer();
}

// ==========================================
// 5. TIMER LOGIC
// ==========================================
function startLocalTimer() {
    // Check if already studying
    db.collection('users').doc(currentUser.uid).get().then(doc => {
        if (doc.data().isStudying && doc.data().studyStartTime) {
            resumeTimer(doc.data().studyStartTime);
        }
    });
}

async function toggleStudyStatus() {
    const userRef = db.collection('users').doc(currentUser.uid);
    const userDoc = await userRef.get();
    const isCurrentlyStudying = userDoc.data().isStudying;

    if (isCurrentlyStudying) {
        // STOP STUDYING
        const startTime = userDoc.data().studyStartTime.toDate();
        const secondsStudied = Math.floor((new Date() - startTime) / 1000);
        
        await userRef.update({
            isStudying: false,
            studyStartTime: null,
            totalStudySeconds: firebase.firestore.FieldValue.increment(secondsStudied)
        });
    } else {
        // START STUDYING
        await userRef.update({
            isStudying: true,
            studyStartTime: firebase.firestore.FieldValue.serverTimestamp()
        });
        resumeTimer(new Date());
    }
}

function resumeTimer(startDate) {
    // Clear existing interval
    if (timerIntervals[currentUser.uid]) clearInterval(timerIntervals[currentUser.uid]);

    // Add a temporary button to UI for current user to stop
    const membersDiv = document.getElementById('membersContainer');
    // Note: In a real app, we'd update the specific DOM element. 
    // For simplicity, we rely on the real-time listener to re-render, 
    // but we need a way to trigger the stop action locally.
    
    // Simple implementation: The real-time listener renders the list.
    // We can add a "Stop" button overlay or modify the render logic above.
    // For this snippet, let's assume the user clicks a global button or 
    // we inject a button into their specific row.
    
    // *Improved Logic*: Inject button into own row after render
    setTimeout(() => {
        const rows = document.querySelectorAll('.member-row');
        rows.forEach(row => {
            if (row.innerHTML.includes('(You)')) {
                if (!row.querySelector('.action-btn')) {
                    const btn = document.createElement('button');
                    btn.className = 'btn action-btn';
                    btn.style.width = 'auto';
                    btn.style.padding = '5px 10px';
                    btn.style.marginTop = '5px';
                    btn.innerText = '⏹ Stop Session';
                    btn.onclick = toggleStudyStatus;
                    row.appendChild(btn);
                }
            }
        });
    }, 100);

    // Update Timer Display Locally (Optional visual feedback)
    timerIntervals[currentUser.uid] = setInterval(() => {
        // Visual update logic can go here if needed
    }, 1000);
}
