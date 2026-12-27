import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getFirestore, collection, addDoc, onSnapshot, query, orderBy, serverTimestamp, doc, setDoc, getDoc, updateDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// SERVICE WORKER REGISTRATION
if ('serviceWorker' in navigator) {
    if (window.location.protocol.startsWith('http')) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js').catch(err => {
                console.warn('Service worker registration failed:', err);
            });
        });
    }
}

// CONFIG
const firebaseConfig = {
    apiKey: "AIzaSyCoi-ZuQQvQjhjOmMhxXarB0C4gA0tn68Q",
    authDomain: "splitsync-9a3d7.firebaseapp.com",
    projectId: "splitsync-9a3d7",
    storageBucket: "splitsync-9a3d7.firebasestorage.app",
    messagingSenderId: "676236175990",
    appId: "1:676236175990:web:af9848bbe4733c794dcd57"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// STATE
let currentRoom = localStorage.getItem('splitsync_room_id');
let currentMode = 'burn'; 
let unsubscribe = null;
let allTransactions = [];
let poolSnapshot = null;
let closeActiveSwipe = null;
let configData = {
    members: ['Me'],
    categories: [
        {name: 'Food', amount: 0, isBill: false},
        {name: 'Transport', amount: 0, isBill: false}
    ],
    budget: 0,
    history: {} 
};
let confirmCallback = null;
let statsView = 'month';
let viewDate = new Date(); 
let editingCategoryName = null;

// EXPORTS
window.openAddModal = openAddModal;
window.openSettings = openSettings;
window.openStats = openStats;
window.closeModal = closeModal;
window.setMode = setMode;
window.saveTransaction = saveTransaction;
window.attemptLogin = attemptLogin;
window.logout = logout;
window.addItem = addItem;
window.removeItem = removeItem;
window.closeConfirm = closeConfirm;
window.setStatsView = setStatsView;
window.changeStatsPeriod = changeStatsPeriod;
window.deleteTxn = deleteTxn;
window.editTxn = editTxn;
window.saveConfig = saveConfig;
window.editCategory = editCategory;
window.toggleBill = toggleBill;

// INIT
checkAuth();

document.getElementById('login-code').addEventListener("keypress", (e) => {
    if (e.key === "Enter") { e.preventDefault(); attemptLogin(); }
});

document.getElementById('add-sheet-content').addEventListener("keypress", (e) => {
    if (e.key === "Enter" && !['TEXTAREA','BUTTON','SELECT'].includes(e.target.tagName)) {
        e.preventDefault(); 
        saveTransaction();
    }
});

document.getElementById('new-cat-amount').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') addItem('categories');
});
document.getElementById('new-cat-name').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') document.getElementById('new-cat-amount').focus();
});

// --- UI UTILS ---
function showToast(msg, type = 'success') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = msg;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => {
        toast.classList.remove('visible');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

function showConfirm(title, msg, onYes) {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-msg').textContent = msg;
    document.getElementById('confirm-modal-overlay').classList.add('open');
    confirmCallback = onYes;
}

function closeConfirm(isYes) {
    document.getElementById('confirm-modal-overlay').classList.remove('open');
    if (isYes && confirmCallback) confirmCallback();
    confirmCallback = null;
}

// --- AUTH ---
function checkAuth() {
    if (currentRoom) {
        document.getElementById('login-screen').classList.add('hidden');
        document.getElementById('room-display').textContent = currentRoom;
        document.getElementById('settings-room-id').textContent = currentRoom;
        poolSnapshot = null;
        loadConfig(); 
        subscribeToData();
    } else {
        document.getElementById('login-screen').classList.remove('hidden');
        document.getElementById('login-code').focus();
    }
}

function attemptLogin() {
    const code = document.getElementById('login-code').value.trim();
    if (code.length > 0) {
        currentRoom = code;
        localStorage.setItem('splitsync_room_id', currentRoom);
        checkAuth();
        showToast(`Welcome to Room ${code}`);
    } else {
        showToast("Please enter a code", "error");
    }
}

function logout() {
    resetHistoryFilters();
    showConfirm("Exit Group", "You will need the code to enter again.", () => {
        localStorage.removeItem('splitsync_room_id');
        currentRoom = null;
        if (unsubscribe) unsubscribe();
        document.getElementById('login-code').value = "";
        checkAuth();
    });
}

// --- CONFIG & SETTINGS ---
async function loadConfig() {
    const docRef = doc(db, "rooms", currentRoom, "config", "main");
    try {
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            let data = docSnap.data();
            if (data.categories && data.categories.length > 0 && typeof data.categories[0] === 'string') {
                data.categories = data.categories.map(c => ({ name: c, amount: 0, isBill: false }));
                await updateDoc(docRef, { categories: data.categories });
            }
            configData = { ...configData, ...data };
            if (!configData.history) configData.history = {};
        } else {
            await setDoc(docRef, configData);
        }
        calculateTotalBudget();
    } catch (e) { console.log("Config load error:", e); }
}

function calculateTotalBudget() {
    let total = 0;
    configData.categories.forEach(c => total += (c.amount || 0));
    configData.budget = total;
    if (poolSnapshot) renderPoolStatus(poolSnapshot);
    document.getElementById('inp-budget-display').value = `₱${money(total)}`;
}

async function saveConfig() {
    calculateTotalBudget();
    
    const now = new Date();
    const historyKey = `${now.getFullYear()}-${now.getMonth()}`;
    
    if (!configData.history) configData.history = {};
    
    configData.history[historyKey] = {
        budget: configData.budget,
        members: [...configData.members],
        categories: JSON.parse(JSON.stringify(configData.categories))
    };

    const docRef = doc(db, "rooms", currentRoom, "config", "main");
    try {
        await setDoc(docRef, configData);
        showToast("Settings saved");
    } catch (e) { showToast("Error saving", "error"); }
}

const pesoFormat = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function money(value) { return pesoFormat.format(Number(value)); }

for (const id of ['inp-amount', 'new-cat-amount']) {
    const field = document.getElementById(id);
    field.addEventListener('blur', () => {
        if (Number.isFinite(field.valueAsNumber)) field.value = field.valueAsNumber.toFixed(2);
    });
}

function openSettings() {
    editingCategoryName = null;
    document.getElementById('btn-add-cat').textContent = "Add";
    renderSettingsLists();
    calculateTotalBudget();
    document.getElementById('settings-modal-overlay').classList.add('open');
}

function renderSettingsLists() {
    const mList = document.getElementById('members-list');
    mList.replaceChildren(...configData.members.map(name => {
        const row = document.createElement('div');
        row.className = 'chip';
        const label = document.createElement('span');
        label.textContent = name;
        const remove = document.createElement('button');
        remove.className = 'del';
        remove.type = 'button';
        remove.textContent = '×';
        remove.setAttribute('aria-label', 'Remove ' + name);
        remove.onclick = () => removeItem('members', name);
        row.append(label, remove);
        return row;
    }));

    const cList = document.getElementById('categories-list');
    
    cList.innerHTML = configData.categories.map(c => {
        const isChecked = c.isBill ? 'checked' : '';
        const billStatus = c.isBill ? 'Bill' : 'Optional';
        return `
        <div class="chip category-chip" onclick="editCategory('${c.name}')">
            <span class="category-name" style="flex:1">
                ${c.name} 
                <span style="color:var(--text-muted); font-weight:400">(₱${money(c.amount)})</span>
            </span>
            <div style="display:flex; align-items:center; gap:10px;">
                <label style="font-size:12px; color:var(--text-muted); display:flex; align-items:center; gap:4px; cursor:pointer" onclick="event.stopPropagation()">
                    <input type="checkbox" onchange="toggleBill('${c.name}')" ${isChecked}> ${billStatus}
                </label>
                <span class="del" onclick="event.stopPropagation(); removeItem('categories', '${c.name}')">&times;</span>
            </div>
        </div>`;
    }).join('');
}

function toggleBill(name) {
    const cat = configData.categories.find(c => c.name === name);
    if (cat) {
        cat.isBill = !cat.isBill;
        saveConfig();
        renderSettingsLists();
    }
}

function editCategory(name) {
    const cat = configData.categories.find(c => c.name === name);
    if (cat) {
        document.getElementById('new-cat-name').value = cat.name;
        document.getElementById('new-cat-amount').value = Number(cat.amount).toFixed(2);
        editingCategoryName = name;
        document.getElementById('btn-add-cat').textContent = "Update";
        document.getElementById('new-cat-name').focus();
    }
}

function addItem(type) {
    if (type === 'members') {
        const input = document.getElementById('new-member');
        const val = input.value.trim();
        if (val && !configData.members.includes(val)) {
            configData.members.push(val);
            saveConfig();
            input.value = '';
            renderSettingsLists();
        }
    } else {
        const nameInput = document.getElementById('new-cat-name');
        const amtInput = document.getElementById('new-cat-amount');
        const name = nameInput.value.trim();
        const amt = parseFloat(amtInput.value) || 0;
        
        if (name) {
            if (editingCategoryName) {
                const idx = configData.categories.findIndex(c => c.name === editingCategoryName);
                if (idx !== -1) {
                    configData.categories[idx] = { ...configData.categories[idx], name: name, amount: amt };
                    saveConfig();
                }
                editingCategoryName = null;
                document.getElementById('btn-add-cat').textContent = "Add";
            } else {
                if (!configData.categories.find(c => c.name === name)) {
                    configData.categories.push({ name: name, amount: amt, isBill: false });
                    saveConfig();
                } else {
                    showToast("Category exists", "error");
                }
            }
            nameInput.value = '';
            amtInput.value = '';
            nameInput.focus();
            renderSettingsLists(); 
        }
    }
}

function removeItem(type, val) {
    showConfirm("Remove Item", `Delete "${val}"?`, () => {
        if (type === 'members') {
            configData[type] = configData[type].filter(item => item !== val);
        } else {
            configData[type] = configData[type].filter(item => item.name !== val);
        }
        saveConfig();
        renderSettingsLists(); 
    });
}

// --- TRANSACTIONS ---
function subscribeToData() {
    if (unsubscribe) unsubscribe();
    document.getElementById('transaction-list').innerHTML = '<div class="loading-spinner">Syncing...</div>';

    const q = query(collection(db, "rooms", currentRoom, "transactions"), orderBy("timestamp", "desc"));
    unsubscribe = onSnapshot(q, (snapshot) => {
        allTransactions = [];
        snapshot.forEach((doc) => allTransactions.push({ id: doc.id, ...doc.data() }));
        renderList(allTransactions);
    }, (error) => {
        document.getElementById('transaction-list').innerHTML = '<div class="empty-state" style="color:var(--danger)">Connection Error.</div>';
    });
}

async function saveTransaction() {
    const amountVal = parseFloat(document.getElementById('inp-amount').value);
    
    if (isNaN(amountVal)) { showToast("Invalid Amount", "error"); return; }
    if (currentMode === 'burn' && amountVal <= 0) { showToast("Expense must be > 0", "error"); return; }
    if (currentMode === 'fuel' && amountVal === 0) { showToast("Amount cannot be 0", "error"); return; }

    const btnSave = document.getElementById('btn-save');
    const editId = document.getElementById('edit-id').value;
    btnSave.classList.add('btn-disabled');
    btnSave.textContent = "Saving...";

    try {
        const descVal = document.getElementById('inp-desc').value.trim();
        const userVal = document.getElementById('inp-user').value;
        const collectionRef = collection(db, "rooms", currentRoom, "transactions");
        const serverTime = serverTimestamp();
        
        const rawDate = document.getElementById('inp-date').value; 
        const dateObj = new Date(rawDate);
        const userTimezoneOffset = dateObj.getTimezoneOffset() * 60000;
        const adjustedDate = new Date(dateObj.getTime() + userTimezoneOffset);
        const dateStr = adjustedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

        let txnData = {};

        if (currentMode === 'fuel') {
            txnData = {
                type: 'fuel',
                amount: amountVal,
                desc: descVal || 'Contribution',
                category: 'Contribution', 
                user: userVal,
                timestamp: serverTime, 
                dateString: dateStr,
                txnDate: rawDate 
            };
        } else {
            const catVal = document.getElementById('inp-cat').value;
            txnData = {
                type: 'burn',
                amount: amountVal,
                desc: descVal || 'Expense',
                category: catVal,
                user: userVal,
                timestamp: serverTime,
                dateString: dateStr,
                txnDate: rawDate 
            };
        }

        if (editId) {
            delete txnData.timestamp; 
            await updateDoc(doc(db, "rooms", currentRoom, "transactions", editId), txnData);
            showToast("Updated");
        } else {
            await addDoc(collectionRef, txnData);
            if (currentMode === 'burn' && userVal !== 'Pool') {
                 await addDoc(collectionRef, {
                    type: 'fuel',
                    amount: amountVal,
                    desc: `Covered: ${descVal || 'Expense'}`,
                    category: 'Contribution',
                    user: userVal,
                    timestamp: serverTime,
                    dateString: dateStr,
                    txnDate: rawDate
                });
                showToast("Saved + Credit Added");
            } else {
                showToast("Saved");
            }
        }
        closeModal('add');
    } catch (e) {
        console.error(e);
        showToast("Error saving", "error");
    } finally {
        btnSave.classList.remove('btn-disabled');
        document.getElementById('edit-id').value = "";
        setMode(mode, false);
    }
}

// --- DASHBOARD ---
function openStats() {
    viewDate = new Date(); 
    setStatsView('month');
    document.getElementById('stats-modal-overlay').classList.add('open');
}

function setStatsView(view) {
    statsView = view;
    document.getElementById('tab-month').className = `toggle-btn ${view==='month' ? 'active' : ''}`;
    document.getElementById('tab-year').className = `toggle-btn ${view==='year' ? 'active' : ''}`;
    renderDashboard();
}

function changeStatsPeriod(offset) {
    if (statsView === 'month') {
        viewDate.setMonth(viewDate.getMonth() + offset);
    } else {
        viewDate.setFullYear(viewDate.getFullYear() + offset);
    }
    renderDashboard();
}

function renderDashboard() {
    const container = document.getElementById('dash-content');
    const targetMonth = viewDate.getMonth();
    const targetYear = viewDate.getFullYear();

    const displayEl = document.getElementById('period-display');
    if (statsView === 'month') {
        displayEl.textContent = viewDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    } else {
        displayEl.textContent = targetYear;
    }

    // --- 1. HISTORY CARRYOVER ---
    const memberCarryover = {}; 
    configData.members.forEach(m => memberCarryover[m] = 0);

    let earliestDate = new Date();
    let hasHistory = false;
    
    allTransactions.forEach(t => {
        let d = t.txnDate ? new Date(t.txnDate) : (t.timestamp ? t.timestamp.toDate() : new Date());
        if(t.txnDate) {
             const parts = t.txnDate.split('-');
             d = new Date(parts[0], parts[1]-1, parts[2]); 
        }
        if (d < earliestDate) earliestDate = d;
        hasHistory = true;
    });

    if (hasHistory) {
        let iterDate = new Date(earliestDate.getFullYear(), earliestDate.getMonth(), 1);
        const viewStart = new Date(targetYear, statsView === 'month' ? targetMonth : 0, 1);

        while (iterDate < viewStart) {
            const iYear = iterDate.getFullYear();
            const iMonth = iterDate.getMonth();
            const historyKey = `${iYear}-${iMonth}`;
            const monthConfig = (configData.history && configData.history[historyKey]) 
                                ? configData.history[historyKey] 
                                : configData;

            let monthBurn = 0;
            const tempCatStats = {}; 

            if(monthConfig.categories) {
                monthConfig.categories.forEach(c => tempCatStats[c.name] = 0);
            }

            allTransactions.forEach(t => {
                let d = t.txnDate ? new Date(t.txnDate) : (t.timestamp ? t.timestamp.toDate() : new Date());
                if(t.txnDate) { 
                    const parts = t.txnDate.split('-');
                    d = new Date(parts[0], parts[1]-1, parts[2]); 
                }

                if (d.getFullYear() === iYear && d.getMonth() === iMonth) {
                    if (t.type === 'burn') {
                        monthBurn += t.amount;
                        if(tempCatStats[t.category] !== undefined) tempCatStats[t.category] += t.amount;
                    } else if (t.type === 'fuel') {
                        if (memberCarryover[t.user] !== undefined) {
                            memberCarryover[t.user] += t.amount; 
                        }
                    }
                }
            });

            // PENDING BILLS LOGIC (HISTORY)
            let pendingBills = 0;
            if(monthConfig.categories) {
                monthConfig.categories.forEach(c => {
                    if(c.isBill) {
                        const spent = tempCatStats[c.name] || 0;
                        if(spent === 0) {
                            pendingBills += (c.amount || 0);
                        }
                    }
                });
            }

            const effectiveBudget = Math.max(monthConfig.budget || 0, monthBurn + pendingBills);
            const memberCount = monthConfig.members ? monthConfig.members.length : 1;
            const targetPerPerson = effectiveBudget / memberCount;

            if (monthConfig.members) {
                monthConfig.members.forEach(m => {
                    if (memberCarryover[m] !== undefined) {
                        memberCarryover[m] -= targetPerPerson;
                    }
                });
            }
            iterDate.setMonth(iterDate.getMonth() + 1);
        }
    }

    // --- 2. CURRENT VIEW DATA ---
    const filtered = allTransactions.filter(t => {
        let tDate = new Date();
        if (t.txnDate) {
            const parts = t.txnDate.split('-');
            tDate = new Date(parts[0], parts[1]-1, parts[2]); 
        } else if (t.timestamp) {
            tDate = t.timestamp.toDate(); 
        }

        if (statsView === 'month') {
            return tDate.getMonth() === targetMonth && tDate.getFullYear() === targetYear;
        } else {
            return tDate.getFullYear() === targetYear;
        }
    });

    const viewKey = `${targetYear}-${targetMonth}`;
    const viewConfig = (configData.history && configData.history[viewKey]) 
                       ? configData.history[viewKey] 
                       : configData;

    let totalBurn = 0;
    const memberStats = {}; 
    const categoryStats = {};

    const viewMembers = viewConfig.members || ['Me'];
    const viewCategories = viewConfig.categories || [];

    viewMembers.forEach(m => memberStats[m] = {fuel: 0});
    viewCategories.forEach(c => categoryStats[c.name] = {spent: 0, budget: c.amount || 0});

    filtered.forEach(t => {
        if (t.type === 'fuel') {
            if (memberStats[t.user]) {
                memberStats[t.user].fuel += t.amount;
            }
        } else {
            totalBurn += t.amount;
            if (!categoryStats[t.category]) categoryStats[t.category] = {spent: 0, budget: 0}; 
            categoryStats[t.category].spent += t.amount;
        }
    });

    // PENDING BILLS LOGIC (CURRENT)
    let totalPendingBills = 0;
    viewCategories.forEach(c => {
        if(c.isBill) {
            const stats = categoryStats[c.name];
            const spent = stats ? stats.spent : 0;
            const budget = c.amount || 0;
            if(spent === 0) {
                totalPendingBills += budget;
            }
        }
    });

    const setBudget = viewConfig.budget || 0;
    const effectiveViewBudget = Math.max(setBudget, totalBurn + totalPendingBills);
    
    const viewMemberCount = viewMembers.length || 1;
    const baseTarget = effectiveViewBudget / viewMemberCount;

    let html = `
        <div class="dash-section" style="margin-top:0">
            <h4>Overview</h4>
            <div class="stat-row">
                <div class="stat-card">
                    <div class="stat-label">Total Target</div>
                    <div class="stat-value" style="color:var(--text)">
                        ₱${money(setBudget)}
                        ${effectiveViewBudget > setBudget ? '<span style="font-size:10px; display:block; color:var(--warning)">(Over Limit)</span>' : ''}
                    </div>
                </div>
                <div class="stat-card">
                    <div class="stat-label">Spent + Pending Bills</div>
                    <div class="stat-value burn">
                        ₱${money((totalBurn + totalPendingBills))}
                        ${totalPendingBills > 0 ? `<span style="font-size:10px; display:block; color:var(--text-muted)">Inc. ₱${money(totalPendingBills)} unpaid bills</span>` : ''}
                    </div>
                </div>
            </div>
        </div>

        <div class="dash-section">
            <h4>Member Breakdown</h4>
            <div class="table-scroll" tabindex="0" role="region" aria-label="Member breakdown"><table class="dash-table">
                <thead>
                    <tr>
                        <th>Name</th>
                        <th>Target</th>
                        <th>Paid</th>
                        <th>To Give</th>
                    </tr>
                </thead>
                <tbody>
                    ${viewMembers.map((name) => {
                        const stats = memberStats[name] || {fuel:0};
                        const carry = memberCarryover[name] || 0;
                        const adjustedTarget = baseTarget - carry;
                        const paid = stats.fuel;
                        const toGive = adjustedTarget - paid;
                        const targetClass = carry > 0 ? 'pos' : (carry < 0 ? 'warn' : '');
                        
                        let toGiveHtml = '';
                        if (toGive > 0) {
                            toGiveHtml = `<span class="neg">-₱${money(toGive)}</span>`;
                        } else {
                            toGiveHtml = `<span class="pos">₱${money(Math.abs(toGive))}</span>`;
                        }

                        return `
                            <tr>
                                <td>${name}</td>
                                <td class="money ${targetClass}">₱${money(adjustedTarget)}</td>
                                <td class="money">₱${money(paid)}</td>
                                <td class="money">${toGiveHtml}</td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table></div>
        </div>

        <div class="dash-section">
            <h4>Category Performance</h4>
             <table class="dash-table">
                <thead>
                    <tr>
                        <th>Category</th>
                        <th>Budget</th>
                        <th>Spent</th>
                        <th>Diff</th>
                    </tr>
                </thead>
                <tbody>
                    ${viewCategories.map(c => {
                        const stats = categoryStats[c.name] || {spent:0};
                        const diff = (c.amount || 0) - stats.spent;
                        const diffClass = diff >= 0 ? 'pos' : 'neg';
                        const isBill = c.isBill;
                        
                        let rowStyle = '';
                        if (stats.spent > (c.amount || 0)) {
                            rowStyle = 'background-color: var(--danger-light)'; 
                        } else if (stats.spent > 0 && stats.spent < (c.amount || 0)) {
                            rowStyle = 'background-color: var(--success-light)';
                        }
                        
                        // Highlight pending bills that are 0 spent
                        if (isBill && stats.spent === 0 && (c.amount||0) > 0) {
                             rowStyle = 'background-color: #FFF7ED;'; 
                        }

                        return `
                            <tr class="${stats.spent > (c.amount || 0) ? "over-budget" : ""}">
                                <td>
                                    ${c.name}
                                    ${isBill ? `<span class="bill-note">${stats.spent === 0 && (c.amount || 0) > 0 ? "Pending bill" : "Bill"}</span>` : ""}
                                    ${(c.amount || 0) > 0 ? `<progress class="budget-progress ${stats.spent > c.amount ? "over" : ""}" max="100" value="${Math.max(0, Math.min(100, stats.spent / c.amount * 100))}" aria-label="Budget utilization"></progress>` : ""}
                                </td>
                                <td class="money">₱${money((c.amount||0))}</td>
                                <td class="money">₱${money(stats.spent)}</td>
                                <td class="money ${diffClass}">₱${money(diff)}</td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table></div>
        </div>
    `;
    container.innerHTML = html;
}

// --- UI & SWIPE ---
function setMode(mode, locked = false) {
    currentMode = mode;
    const title = document.getElementById('entry-form-title');
    title.textContent = (locked ? 'Edit ' : 'Add ') + (mode === 'burn' ? 'expense' : 'contribution');
    document.getElementById('add-sheet-content').dataset.entryMode = mode;
    
    const userSel = document.getElementById('inp-user');
    const catSel = document.getElementById('inp-cat');
    const grpCat = document.getElementById('grp-cat');
    const grpDate = document.getElementById('grp-date');
    const lblUser = document.getElementById('lbl-user');

    grpDate.classList.remove('hidden');

    if (mode === 'burn') {
        lblUser.textContent = "Who Paid?";
        grpCat.classList.remove('hidden');
        
        let userOpts = `<option value="Pool">Pool</option>`;
        userOpts += configData.members.map(m => `<option value="${m}">${m}</option>`).join('');
        userSel.innerHTML = userOpts;
        catSel.innerHTML = configData.categories.map(c => `<option value="${c.name}">${c.name}</option>`).join('');

        const btn = document.getElementById('btn-save');
        btn.className = `btn btn-save burn`;
        btn.textContent = document.getElementById('edit-id').value ? 'Update expense' : 'Save expense';
    } else {
        lblUser.textContent = "Who Gave?";
        grpCat.classList.add('hidden'); 
        
        userSel.innerHTML = configData.members.map(m => `<option value="${m}">${m}</option>`).join('');

        const btn = document.getElementById('btn-save');
        btn.className = `btn btn-save fuel`;
        btn.textContent = document.getElementById('edit-id').value ? 'Update contribution' : 'Save contribution';
    }
}

function openAddModal(mode = "burn") {
    document.getElementById('edit-id').value = "";
    const today = new Date();
    const localDate = [today.getFullYear(), String(today.getMonth()+1).padStart(2,'0'), String(today.getDate()).padStart(2,'0')].join('-');
    document.getElementById('inp-date').value = localDate;
    document.getElementById('inp-amount').value = '';
    document.getElementById('inp-desc').value = '';
    setMode(mode, false); 
    document.getElementById('add-modal-overlay').classList.add('open');
    document.getElementById('entry-form-title').focus();
}

function closeModal(type) {
    const id = type === 'settings' ? 'settings-modal-overlay' : 
               type === 'stats' ? 'stats-modal-overlay' : 'add-modal-overlay';
    const overlay = document.getElementById(id);
    if (!overlay) return;
    overlay.classList.remove('open');
}


function poolWarning(balance, pending) {
    if (balance < 0) return ['deficit', 'Pool deficit', `Add ₱${money(-balance / 100)} to clear the deficit.`];
    if (pending > balance) return ['low', 'Pool running low', `₱${money((pending - balance) / 100)} short of this month’s unpaid bills.`];
    if (balance === 0) return ['low', 'Pool empty', 'Add funds before your next expense.'];
    return ['safe', 'Pool is safe', ''];
}

function renderPoolStatus({balance, spending}) {
    // Match the dashboard's pending bill rule: no spending in the bill category.
    const pending = configData.categories.reduce((sum, category) => {
        if (!category.isBill || spending.get(category.name)) return sum;
        return sum + Math.round((category.amount || 0) * 100);
    }, 0);
    const [state, title, note] = poolWarning(balance, pending);
    document.getElementById('status-display').innerHTML =
        `<span class="status-badge ${state}">${title}</span>${note ? `<small>${note}</small>` : ''}`;
}

function renderList(transactions) {
    let totalFuel = 0, totalBurn = 0;
    const spending = new Map();
    const endOfToday = new Date();
    endOfToday.setHours(23,59,59,999);
    
    transactions.forEach(t => {
        let tDate = new Date();
        if (t.txnDate) {
            const parts = t.txnDate.split('-');
            tDate = new Date(parts[0], parts[1]-1, parts[2]); 
        } else if (t.timestamp) {
            tDate = t.timestamp.toDate(); 
        }
        
        if (tDate <= endOfToday) {
            if (t.type === 'fuel') totalFuel += t.amount;
            else {
                totalBurn += t.amount;
                if (tDate.getFullYear() === endOfToday.getFullYear() && tDate.getMonth() === endOfToday.getMonth()) {
                    spending.set(t.category, (spending.get(t.category) || 0) + Math.round(t.amount * 100));
                }
            }
        }
    });

    const balance = Math.round((totalFuel - totalBurn) * 100);
    document.getElementById('pool-balance').textContent = `₱${money(balance / 100)}`;
    poolSnapshot = {balance, spending};
    renderPoolStatus(poolSnapshot);
    renderHistory(transactions);
}

function historyDate(t) {
    if (t.txnDate) {
        const p = t.txnDate.split('-').map(Number);
        return new Date(p[0], p[1]-1, p[2]);
    }
    if (t.timestamp && typeof t.timestamp.toDate === 'function') return t.timestamp.toDate();
    const d = new Date(t.dateString || '');
    return Number.isNaN(d.getTime()) ? null : d;
}
function historyEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function historyOptions(id, values, label) {
    const select = document.getElementById(id);
    const previous = select.value;
    select.replaceChildren(new Option(label, ''));
    [...new Set(values.filter(Boolean))].sort((a,b)=>String(a).localeCompare(String(b))).forEach(v=>select.add(new Option(v,v)));
    if ([...select.options].some(o=>o.value===previous)) select.value=previous;
}
function renderHistory(transactions = allTransactions) {
    closeActiveSwipe?.();
    const list = document.getElementById('transaction-list');
    historyOptions('history-member', transactions.map(t=>t.user), 'All members');
    historyOptions('history-category', transactions.map(t=>t.category), 'All categories');
    const search = document.getElementById('history-search').value.trim().toLowerCase();
    const type = document.getElementById('history-type').value;
    const member = document.getElementById('history-member').value;
    const category = document.getElementById('history-category').value;
    const visible = transactions.filter(t => (!type || t.type===type) && (!member || t.user===member) && (!category || t.category===category) && (!search || [t.desc,t.user,t.category,t.amount,t.txnDate,t.dateString,t.type==='fuel'?'contribution':'expense'].some(v=>String(v??'').toLowerCase().includes(search))));
    visible.sort((a,b)=>(historyDate(b)?.getTime() ?? -Infinity)-(historyDate(a)?.getTime() ?? -Infinity));
    document.getElementById('history-count').textContent = visible.length + ' of ' + transactions.length + ' transactions';
    if (!visible.length) {
        list.innerHTML = '<div class="empty-state">'+(transactions.length?'No matching transactions. Try clearing filters.':'No transactions yet. Tap + to start.')+'</div>';
        return;
    }
    let previous = null;
    list.innerHTML = visible.map(t=>{
        const date = historyDate(t);
        const key = date && !Number.isNaN(date.getTime()) ? date.toDateString() : 'Unknown date';
        const heading = key!==previous ? '<h3 class="history-date">'+historyEscape(key==='Unknown date'?key:date.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric'}))+'</h3>' : '';
        previous=key;
        const sign = t.type==='burn' ? '-' : (t.amount<0?'−':'+');
        return heading + `<div class="swipe-container" id="txn-${historyEscape(t.id)}">
            <button type="button" class="swipe-bg edit">Edit</button><button type="button" class="swipe-bg delete">Delete</button>
            <div class="txn-item" role="button" tabindex="0" aria-label="Edit transaction">
                <div class="txn-info"><h4>${historyEscape(t.desc || t.category || (t.type==='fuel'?'Contribution':'Expense'))}</h4><p>${historyEscape(t.user)}${t.category?' • '+historyEscape(t.category):''}</p></div>
                <div class="txn-amount ${t.type==='fuel'?'fuel':'burn'} ${t.amount<0?'negative':''}">${sign}₱${money(Math.abs(t.amount))}</div>
            </div></div>`;
    }).join('');
    visible.forEach(t=>{
        const el=document.getElementById('txn-'+t.id).querySelector('.txn-item');
        attachSwipeListeners(el,t.id);
        el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();editTxn(t.id);}});
    });
}
function resetHistoryFilters() {
    ['history-search','history-type','history-member','history-category'].forEach(id=>document.getElementById(id).value='');
}
document.getElementById('history-search').addEventListener('input',()=>renderHistory());
['history-type','history-member','history-category'].forEach(id=>document.getElementById(id).addEventListener('change',()=>renderHistory()));
document.getElementById('history-clear').addEventListener('click',()=>{resetHistoryFilters();renderHistory();});
document.getElementById('filter-toggle').addEventListener('click',e=>{
    const panel=document.getElementById('history-filters');
    panel.hidden=!panel.hidden;
    e.currentTarget.setAttribute('aria-expanded',String(!panel.hidden));
});

function deleteTxn(id) {
    showConfirm("Delete Item", "Cannot undo.", async () => {
        try { await deleteDoc(doc(db, "rooms", currentRoom, "transactions", id)); showToast("Deleted"); } 
        catch(e) { showToast("Error", "error"); }
    });
}

function editTxn(id) {
    const txn = allTransactions.find(t => t.id === id);
    if (!txn) return;
    document.getElementById('edit-id').value = id;
    document.getElementById('inp-amount').value = Number(txn.amount).toFixed(2);
    document.getElementById('inp-desc').value = txn.desc;
    setMode(txn.type, true);
    document.getElementById('inp-user').value = txn.user;
    if (txn.type === 'burn') document.getElementById('inp-cat').value = txn.category;
    if (txn.txnDate) {
        document.getElementById('inp-date').value = txn.txnDate;
    } else if (txn.dateString) {
        const d = new Date(txn.dateString);
        if(!isNaN(d)) document.getElementById('inp-date').valueAsDate = d;
    }
    document.getElementById('add-modal-overlay').classList.add('open');
    closeActiveSwipe?.();
}

const swipeMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function attachSwipeListeners(element, id) {
    let start, axis, dx, moved, origin = 0;
    let position = 0, velocity = 0, target = 0, frame = 0, lastTime;
    element.style.transition = 'none';

    function paint() {
        element.style.transform = `translateX(${position}px)`;
    }

    // Follow the finger with a fast spring, then soften the landing on release.
    function tick(now) {
        const dragging = axis === 'swipe';
        const frequency = dragging ? 96 : 26;
        const damping = dragging ? .84 : .72;
        let remaining = Math.min((now - lastTime) / 1000, .04);
        lastTime = now;
        while (remaining > 0) {
            const dt = Math.min(remaining, 1 / 300);
            velocity += ((target - position) * frequency ** 2 - 2 * damping * frequency * velocity) * dt;
            position += velocity * dt;
            remaining -= dt;
        }
        if (Math.abs(target - position) < .1 && Math.abs(velocity) < 3) {
            position = target;
            velocity = frame = 0;
        } else frame = requestAnimationFrame(tick);
        paint();
    }

    function follow(offset) {
        target = offset;
        if (swipeMotion.matches) {
            if (frame) cancelAnimationFrame(frame);
            frame = velocity = 0;
            position = target;
            paint();
        } else if (!frame && position !== target) {
            lastTime = performance.now();
            frame = requestAnimationFrame(tick);
        }
    }

    function settle(offset = 0) {
        axis = 'idle';
        velocity = Math.max(-450, Math.min(450, velocity));
        if (!offset && closeActiveSwipe === cancel) closeActiveSwipe = null;
        follow(offset);
    }

    function cancel() {
        moved = true;
        settle();
        axis = 'scroll';
    }
    element.addEventListener('touchstart', e => {
        if (e.touches.length !== 1) return cancel();
        start = e.touches[0];
        axis = null;
        dx = 0;
        moved = false;
    }, {passive: true});
    element.addEventListener('touchmove', e => {
        if (axis === 'scroll') return;
        if (e.touches.length !== 1) return cancel();
        dx = e.touches[0].clientX - start.clientX;
        const x = Math.abs(dx), y = Math.abs(e.touches[0].clientY - start.clientY);
        if (Math.max(x, y) > 7) moved = true;
        if (!axis) {
            if (y >= 8 && x < 2 * y) return cancel();
            if (x < 18 || x < 2 * y) return;
            if (closeActiveSwipe !== cancel) closeActiveSwipe?.();
            closeActiveSwipe = cancel;
            axis = 'swipe';
            origin = position;
        }
        if (y > 16 && x < 1.5 * y) return cancel();
        const drag = origin + Math.sign(dx) * Math.max(0, x - 18);
        const distance = Math.abs(drag);
        // Ease into resistance beyond the action width instead of hitting a hard stop.
        const travel = distance <= 100 ? distance : 100 + 32 * Math.tanh((distance - 100) / 32);
        follow(Math.sign(drag) * travel);
    }, {passive: true});
    element.addEventListener('touchend', () => {
        if (axis !== 'swipe') return;
        const target = origin + dx;
        settle(Math.abs(target) >= 88 && (Math.abs(origin) >= 50 || Math.abs(dx) >= 88)
            ? Math.sign(target) * 100 : 0);
    });
    element.addEventListener('touchcancel', cancel);
    element.addEventListener('click', () => {
        if (!moved) editTxn(id);
        moved = false;
    });
    const container = element.parentElement;
    container.querySelector('.swipe-bg.delete').onclick = () => deleteTxn(id);
    container.querySelector('.swipe-bg.edit').onclick = () => editTxn(id);
}

/* v2.3 PWA and accessibility helpers */
let installPrompt = null;
let refreshing = false;
window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); installPrompt = event;
    document.getElementById('native-install').hidden = false;
});
window.addEventListener('appinstalled', () => {
    installPrompt = null;
    document.getElementById('native-install').hidden = true;
    document.getElementById('install-status').textContent = 'SplitSync installed.';
});
window.showInstallGuide = () => {
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    document.getElementById('native-install').hidden = installed || !installPrompt;
    document.getElementById('install-status').textContent = installed ? 'You are already using the installed app.' : '';
    document.getElementById('install-guide').showModal();
};
document.getElementById('native-install').addEventListener('click', async () => {
    if (!installPrompt) return;
    const prompt = installPrompt; installPrompt = null;
    try { await prompt.prompt(); await prompt.userChoice; } catch (error) { console.warn(error); }
    document.getElementById('native-install').hidden = true;
});
window.refreshSplitSync = async () => {
    if (refreshing) return;
    if (!navigator.onLine) { showToast('Connect to the internet to refresh.', 'error'); return; }
    refreshing = true;
    try {
        if ('serviceWorker' in navigator) {
            const registration = await navigator.serviceWorker.getRegistration();
            if (registration) {
                await registration.update();
                const worker = registration.installing || registration.waiting;
                if (worker && worker.state !== 'activated' && worker.state !== 'redundant') {
                    await new Promise(resolve => {
                        const done = () => { if (['activated','redundant'].includes(worker.state)) resolve(); };
                        worker.addEventListener('statechange', done);
                        setTimeout(resolve, 5000); done();
                    });
                }
            }
        }
    } catch (error) { console.warn('Update check failed:', error); }
    location.reload();
};
document.getElementById('code-visibility').addEventListener('click', event => {
    const input = document.getElementById('login-code');
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    event.currentTarget.textContent = visible ? 'Hide' : 'Show';
    event.currentTarget.setAttribute('aria-pressed', String(visible));
    event.currentTarget.setAttribute('aria-label', visible ? 'Hide room code' : 'Show room code');
});
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (document.getElementById('confirm-modal-overlay').classList.contains('open')) closeConfirm(false);
    else for (const type of ['add','stats','settings']) {
        if (document.getElementById(type+'-modal-overlay').classList.contains('open')) { closeModal(type); break; }
    }
});

/* v2.4: dismiss native dialogs only when the pointer starts and ends outside */
for (const id of ['nav-menu']) {
    const dialog = document.getElementById(id);
    let outsideStart = false;
    const outside = event => {
        const r = dialog.getBoundingClientRect();
        return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
    };
    dialog.addEventListener('pointerdown', event => { outsideStart = event.target === dialog && outside(event); });
    dialog.addEventListener('click', event => {
        if (outsideStart && event.target === dialog && outside(event)) dialog.close();
        outsideStart = false;
    });
    dialog.addEventListener('pointercancel', () => { outsideStart = false; });
}

/* v2.5 floating action speed dial */
const fabMenu = document.getElementById('fab-menu');
const fabToggle = document.getElementById('fab-toggle');
const fabOptions = document.getElementById('fab-options');
function setFabExpanded(expanded) {
    if (!expanded && fabOptions.contains(document.activeElement)) fabToggle.focus();
    fabMenu.classList.toggle('expanded', expanded);
    fabToggle.setAttribute('aria-expanded', String(expanded));
    fabToggle.setAttribute('aria-label', expanded ? 'Close transaction options' : 'Add transaction');
    fabOptions.inert = !expanded;
    fabOptions.setAttribute('aria-hidden', String(!expanded));
}
fabToggle.addEventListener('click', () => setFabExpanded(!fabMenu.classList.contains('expanded')));
fabOptions.querySelectorAll('[data-entry-mode]').forEach(button => {
    button.addEventListener('click', () => {
        setFabExpanded(false);
        openAddModal(button.dataset.entryMode);
    });
});
document.addEventListener('pointerdown', event => {
    if (fabMenu.classList.contains('expanded') && !fabMenu.contains(event.target)) setFabExpanded(false);
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && fabMenu.classList.contains('expanded')) {
        setFabExpanded(false); fabToggle.focus();
    }
});
