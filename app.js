// ==========================================
// 1. إعدادات قاعدة البيانات السحابية الدائمة (Firebase)
// ==========================================
const firebaseConfig = {
    apiKey: "AIzaSyAaBoshKk2_-7n_Jvt1PWDCbkObE9_CBqpI",
    authDomain: "wisal-flights.firebaseapp.com",
    databaseURL: "https://wisal-flights-default-rtdb.firebaseio.com",
    projectId: "wisal-flights",
    storageBucket: "wisal-flights.firebasestorage.app",
    messagingSenderId: "1018982639164",
    appId: "1:1018982639164:web:fc084bf153143feacb8539",
    measurementId: "G-F7GZZP6QFC"
};

let db = null;
try {
    firebase.initializeApp(firebaseConfig);
    db = firebase.database();
} catch (e) {
    console.error("خطأ في تهيئة Firebase:", e);
}

let bookings = [];
let notifiedIds = JSON.parse(localStorage.getItem('wisal_notified_ids')) || [];

const tripTypeLabels = {
    'one_way': 'ذهاب فقط',
    'round_fixed': 'ذهاب وعودة محدد',
    'go_fixed_return_open': 'ذهاب محدد وعودة مفتوح',
    'both_open': 'ذهاب مفتوح وعودة مفتوح'
};

// ==========================================
// 2. محرك الاتصال والمزامنة الدائمة مع السحابة وإصلاح الإحصائيات
// ==========================================
window.addEventListener('DOMContentLoaded', () => {
    addPassengerRow();
    fetchBookingsFromCloud();
});

function normalizeBookingsArray(rawData) {
    const loadedArray = Array.isArray(rawData)
        ? rawData.filter(item => item !== null && item !== undefined)
        : Object.values(rawData).filter(item => item !== null && item !== undefined);

    return loadedArray.map(b => {
        if (!b.passengers || !Array.isArray(b.passengers)) {
            b.passengers = [{
                name: b.passengerName || 'عميل غير مسجل',
                passport: b.passportNumber || '---',
                phone: b.phone || '000000000'
            }];
        }
        return b;
    });
}

function fetchBookingsFromCloud() {
    if (db) {
        db.ref('bookings').on('value', (snapshot) => {
            const rawData = snapshot.val();
            if (rawData) {
                bookings = normalizeBookingsArray(rawData);
                bookings.sort((a, b) => {
                    const dateA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
                    const dateB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
                    return dateB - dateA;
                });
                localStorage.setItem('wisal_flights_data', JSON.stringify(bookings));
            } else {
                bookings = [];
            }
            renderTable();
            updateStatisticsEngine();
        }, (error) => {
            console.error("خطأ في جلب البيانات:", error);
            alert("❌ تعذر جلب البيانات من Firebase (تأكد من إعدادات Rules): " + error.message);
            loadFromLocalStorageFallback();
        });
    } else {
        alert("❌ لا يوجد اتصال بقاعدة البيانات السحابية Firebase!");
        loadFromLocalStorageFallback();
    }
}

function loadFromLocalStorageFallback() {
    const localData = localStorage.getItem('wisal_flights_data');
    if (localData) {
        bookings = normalizeBookingsArray(JSON.parse(localData));
    } else {
        bookings = [];
    }
    renderTable();
    updateStatisticsEngine();
}

// حفظ حجز واحد بمعرّفه المستقل لمنع تعارض الأجهزة أو حذف البيانات
function saveSingleBookingToCloud(bookingData) {
    if (!db) {
        alert("❌ لا يوجد اتصال بقاعدة البيانات السحابية Firebase!");
        return;
    }
    if (!bookingData || !bookingData.id) {
        alert("❌ معرّف الحجز مفقود، يرجى المحاولة مرة أخرى.");
        return;
    }

    db.ref('bookings/' + bookingData.id).set(bookingData)
        .then(() => {
            console.log("✅ تمت المزامنة الفورية مع السحابة:", bookingData.id);
        })
        .catch((err) => {
            console.error("فشل الحفظ السحابي:", err);
            alert("❌ فشل الحفظ في السحابة (تأكد من قواعد Firebase): " + err.message);
        });
}

function saveToCloudAndLocal() {
    localStorage.setItem('wisal_flights_data', JSON.stringify(bookings));
    renderTable();
    updateStatisticsEngine();
}

// ==========================================
// 3. إدارة صفوف المسافرين (أزرار متعددة)
// ==========================================
function addPassengerRow(name = '', passport = '', phone = '') {
    const container = document.getElementById('passengersListContainer');
    const rowId = 'pass_' + Date.now() + Math.random().toString(36).substr(2, 5);

    const div = document.createElement('div');
    div.className = 'passenger-item-card';
    div.id = rowId;
    div.innerHTML = `
        <div class="input-group">
            <label><i class="fa-solid fa-user"></i> اسم المسافر الكامل *</label>
            <input type="text" class="p-name" required value="${name}" placeholder="اسم المسافر كما في الجواز...">
        </div>
        <div class="input-group">
            <label><i class="fa-solid fa-passport"></i> رقم الجواز *</label>
            <input type="text" class="p-passport" required value="${passport}" placeholder="رقم الجواز...">
        </div>
        <div class="input-group">
            <label><i class="fa-solid fa-phone"></i> رقم جوال الواتساب *</label>
            <input type="tel" class="p-phone" required value="${phone}" placeholder="96777xxxxxxx">
        </div>
        <div>
            <button type="button" class="remove-passenger-btn" title="حذف هذا الشخص" onclick="removePassengerRow('${rowId}')">
                <i class="fa-solid fa-trash"></i>
            </button>
        </div>
    `;
    container.appendChild(div);
}

function removePassengerRow(rowId) {
    const container = document.getElementById('passengersListContainer');
    if (container.children.length <= 1) {
        alert("⚠️ يجب أن يحتوي الحجز على مسافر واحد على الأقل.");
        return;
    }
    const row = document.getElementById(rowId);
    if (row) row.remove();
}

// ==========================================
// 4. التحكم الذكي بأزرار الرحلات
// ==========================================
function selectTripType(type) {
    document.getElementById('tripType').value = type;
    
    document.querySelectorAll('.trip-btn').forEach(btn => {
        btn.classList.remove('active');
        if (btn.dataset.type === type) btn.classList.add('active');
    });

    const goGroup = document.getElementById('goDateGroup');
    const returnGroup = document.getElementById('returnDateGroup');
    const goInput = document.getElementById('goDate');
    const returnInput = document.getElementById('returnDate');

    if (type === 'one_way') {
        goGroup.classList.remove('hidden');
        goInput.required = true;
        returnGroup.classList.add('hidden');
        returnInput.required = false;
        returnInput.value = '';
    } else if (type === 'round_fixed') {
        goGroup.classList.remove('hidden');
        goInput.required = true;
        returnGroup.classList.remove('hidden');
        returnInput.required = true;
    } else if (type === 'go_fixed_return_open') {
        goGroup.classList.remove('hidden');
        goInput.required = true;
        returnGroup.classList.add('hidden');
        returnInput.required = false;
        returnInput.value = '';
    } else if (type === 'both_open') {
        goGroup.classList.add('hidden');
        goInput.required = false;
        goInput.value = '';
        returnGroup.classList.add('hidden');
        returnInput.required = false;
        returnInput.value = '';
    }

    document.getElementById('previewTripStatus').innerText = `نوع الرحلة: ${tripTypeLabels[type]}`;
    updateSmartPreview();
}

function updateSmartPreview() {
    const type = document.getElementById('tripType').value;
    const goDateVal = document.getElementById('goDate').value;
    const previewEl = document.getElementById('previewAlertTime');

    if (type === 'both_open') {
        previewEl.innerText = "تذكرة مفتوحة بالكامل للمتابعة";
        return;
    }

    if (!goDateVal) {
        previewEl.innerText = "يرجى تحديد تاريخ الرحلة...";
        return;
    }

    const flightTime = new Date(goDateVal);
    const alertTime = new Date(flightTime.getTime() - (48 * 60 * 60 * 1000));
    previewEl.innerText = alertTime.toLocaleString('ar-YE', {
        weekday: 'long', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
}

// ==========================================
// 5. حفظ البيانات وتخزينها بأمان تام
// ==========================================
function saveBooking(e) {
    e.preventDefault();

    const passengerCards = document.querySelectorAll('.passenger-item-card');
    const passengersList = [];

    passengerCards.forEach(card => {
        const name = card.querySelector('.p-name').value.trim();
        const passport = card.querySelector('.p-passport').value.trim();
        const phone = card.querySelector('.p-phone').value.trim();
        if (name && passport && phone) {
            passengersList.push({