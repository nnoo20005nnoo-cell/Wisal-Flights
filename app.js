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
    if (!firebase.apps || firebase.apps.length === 0) {
        firebase.initializeApp(firebaseConfig);
    }
    db = firebase.database();
} catch (e) {
    console.error("خطأ في تهيئة Firebase:", e);
}

let bookings = [];
let notifiedIds = JSON.parse(localStorage.getItem('wisal_notified_ids')) || [];
let pendingTicketImages = []; // صور التذاكر المرفوعة للحجز الحالي (تُحفظ داخل السحابة)
let currentEditingImages = []; // صور التذاكر الموجودة مسبقاً أثناء التعديل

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
    ensureTicketImageUploaderUI();
    ensureTicketImageModalUI();
    fetchBookingsFromCloud();
});

function parseSafeDate(val) {
    if (!val) return null;
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
}

function normalizeBookingsArray(rawData) {
    if (!rawData) return [];

    let entries = [];
    if (Array.isArray(rawData)) {
        rawData.forEach((item, idx) => {
            if (item && typeof item === 'object') {
                entries.push({ key: item.id || String(idx), data: item });
            }
        });
    } else if (typeof rawData === 'object') {
        Object.entries(rawData).forEach(([key, item]) => {
            if (item && typeof item === 'object') {
                entries.push({ key, data: item });
            }
        });
    }

    return entries.map(({ key, data }) => {
        const booking = { ...data };
        booking.id = booking.id || key;

        if (!booking.passengers || !Array.isArray(booking.passengers)) {
            booking.passengers = [{
                name: booking.passengerName || 'عميل غير مسجل',
                passport: booking.passportNumber || '---',
                phone: booking.phone || '000000000'
            }];
        }

        if (!Array.isArray(booking.ticketImages)) {
            booking.ticketImages = [];
        }

        return booking;
    });
}

function fetchBookingsFromCloud() {
    if (!db) {
        alert("❌ لا يوجد اتصال بقاعدة البيانات السحابية Firebase!");
        loadFromLocalStorageFallback();
        return;
    }

    db.ref('bookings').off('value');
    db.ref('bookings').on('value', (snapshot) => {
        const rawData = snapshot.val();
        bookings = normalizeBookingsArray(rawData);

        bookings.sort((a, b) => {
            const timeA = parseSafeDate(a.updatedAt) ? parseSafeDate(a.updatedAt).getTime() : 0;
            const timeB = parseSafeDate(b.updatedAt) ? parseSafeDate(b.updatedAt).getTime() : 0;
            return timeB - timeA;
        });

        try {
            localStorage.setItem('wisal_flights_data', JSON.stringify(bookings));
        } catch (e) {
            console.warn("تعذر حفظ نسخة محلية بسبب حجم الصور:", e);
        }

        renderTable();
        updateStatisticsEngine();
    }, (error) => {
        console.error("خطأ في جلب البيانات:", error);
        alert("❌ تعذر جلب البيانات من Firebase (تأكد من إعدادات Rules): " + error.message);
        loadFromLocalStorageFallback();
    });
}

function loadFromLocalStorageFallback() {
    const localData = localStorage.getItem('wisal_flights_data');
    if (localData) {
        try {
            bookings = normalizeBookingsArray(JSON.parse(localData));
        } catch (e) {
            bookings = [];
        }
    } else {
        bookings = [];
    }
    renderTable();
    updateStatisticsEngine();
}

function saveSingleBookingToCloud(bookingData) {
    if (!db) {
        alert("❌ لا يوجد اتصال بقاعدة البيانات السحابية Firebase!");
        return Promise.reject(new Error("No Firebase DB"));
    }
    if (!bookingData || !bookingData.id) {
        alert("❌ معرّف الحجز مفقود.");
        return Promise.reject(new Error("Missing booking id"));
    }

    return db.ref('bookings/' + bookingData.id).set(bookingData)
        .then(() => {
            console.log("✅ تمت المزامنة السحابية الفورية:", bookingData.id);
        })
        .catch((err) => {
            console.error("فشل الحفظ السحابي:", err);
            alert("❌ فشل الحفظ في السحابة (تحقق من قواعد Firebase): " + err.message);
            throw err;
        });
}

function saveToCloudAndLocal() {
    try {
        localStorage.setItem('wisal_flights_data', JSON.stringify(bookings));
    } catch (e) {
        console.warn("تخطي التخزين المحلي الكبير:", e);
    }
    renderTable();
    updateStatisticsEngine();
}

// ==========================================
// 2.5 إدارة صور التذاكر داخل السحابة (بدون تخزين خارجي)
// ==========================================
function ensureTicketImageUploaderUI() {
    const form = document.getElementById('flightForm');
    if (!form || document.getElementById('ticketImagesSection')) return;

    const submitBtn = document.getElementById('submitBtn');
    const section = document.createElement('div');
    section.id = 'ticketImagesSection';
    section.style.cssText = "margin: 14px 0; padding: 12px; border: 1px dashed #94a3b8; border-radius: 10px; background: #f8fafc;";
    section.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
            <label for="ticketImagesInput" style="font-weight:700; color:#0f172a; cursor:pointer; margin:0;">
                <i class="fa-solid fa-image"></i> صور التذاكر (تُحفظ تلقائياً في السحابة لجميع الأجهزة)
            </label>
            <input type="file" id="ticketImagesInput" accept="image/*" multiple onchange="handleTicketImagesSelected(event)" style="max-width:100%;">
        </div>
        <div id="ticketImagesPreview" style="display:flex; flex-wrap:wrap; gap:8px;"></div>
    `;

    if (submitBtn && submitBtn.parentNode) {
        submitBtn.parentNode.insertBefore(section, submitBtn);
    } else {
        form.appendChild(section);
    }
}

function compressImageToBase64(file, maxWidth = 1100, quality = 0.72) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("فشل قراءة الصورة"));
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => reject(new Error("ملف صورة غير صالح"));
            img.onload = () => {
                let width = img.width;
                let height = img.height;

                if (width > maxWidth) {
                    height = Math.round((height * maxWidth) / width);
                    width = maxWidth;
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);

                const dataUrl = canvas.toDataURL('image/jpeg', quality);
                resolve({
                    name: file.name || 'ticket.jpg',
                    dataUrl,
                    uploadedAt: new Date().toISOString()
                });
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

async function handleTicketImagesSelected(event) {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;

    for (const file of files) {
        if (!file.type.startsWith('image/')) continue;
        try {
            const compressed = await compressImageToBase64(file);
            pendingTicketImages.push(compressed);
        } catch (err) {
            console.error(err);
            alert("⚠️ تعذر معالجة الصورة: " + file.name);
        }
    }

    event.target.value = '';
    renderTicketImagesPreview();
}

function removePendingImage(index) {
    pendingTicketImages.splice(index, 1);
    renderTicketImagesPreview();
}

function removeExistingImage(index) {
    currentEditingImages.splice(index, 1);
    renderTicketImagesPreview();
}

function renderTicketImagesPreview() {
    const preview = document.getElementById('ticketImagesPreview');
    if (!preview) return;

    const existingHtml = currentEditingImages.map((img, idx) => `
        <div style="position:relative; width:84px; height:84px; border-radius:8px; overflow:hidden; border:1px solid #cbd5e1;">
            <img src="${img.dataUrl}" alt="${img.name || 'تذكرة'}" style="width:100%; height:100%; object-fit:cover; cursor:pointer;" onclick="openTicketImageModal('${img.dataUrl}')">
            <button type="button" onclick="removeExistingImage(${idx})" title="حذف الصورة" style="position:absolute; top:2px; left:2px; background:#dc2626; color:#fff; border:none; border-radius:50%; width:20px; height:20px; font-size:11px; cursor:pointer;">×</button>
        </div>
    `).join('');

    const pendingHtml = pendingTicketImages.map((img, idx) => `
        <div style="position:relative; width:84px; height:84px; border-radius:8px; overflow:hidden; border:2px solid #0284c7;">
            <img src="${img.dataUrl}" alt="${img.name || 'تذكرة جديدة'}" style="width:100%; height:100%; object-fit:cover; cursor:pointer;" onclick="openTicketImageModal('${img.dataUrl}')">
            <button type="button" onclick="removePendingImage(${idx})" title="حذف الصورة" style="position:absolute; top:2px; left:2px; background:#dc2626; color:#fff; border:none; border-radius:50%; width:20px; height:20px; font-size:11px; cursor:pointer;">×</button>
        </div>
    `).join('');

    preview.innerHTML = existingHtml + pendingHtml;
}

function ensureTicketImageModalUI() {
    if (document.getElementById('ticketImageModal')) return;
    const modal = document.createElement('div');
    modal.id = 'ticketImageModal';
    modal.style.cssText = "display:none; position:fixed; inset:0; background:rgba(0,0,0,0.82); z-index:9999; align-items:center; justify-content:center; padding:16px;";
    modal.innerHTML = `
        <div style="position:relative; max-width:92vw; max-height:90vh; background:#fff; padding:10px; border-radius:10px;">
            <button type="button" onclick="closeTicketImageModal()" style="position:absolute; top:8px; left:8px; background:#0f172a; color:#fff; border:none; border-radius:6px; padding:4px 10px; cursor:pointer;">إغلاق ×</button>
            <img id="ticketModalImg" src="" alt="صورة التذكرة" style="max-width:86vw; max-height:80vh; display:block; border-radius:6px;">
        </div>
    `;
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeTicketImageModal();
    });
    document.body.appendChild(modal);
}

function openTicketImageModal(dataUrl) {
    ensureTicketImageModalUI();
    const modal = document.getElementById('ticketImageModal');
    const img = document.getElementById('ticketModalImg');
    if (modal && img) {
        img.src = dataUrl;
        modal.style.display = 'flex';
    }
}

function closeTicketImageModal() {
    const modal = document.getElementById('ticketImageModal');
    if (modal) modal.style.display = 'none';
}

function viewBookingImages(bookingId) {
    const b = bookings.find(item => item.id === bookingId);
    if (!b || !Array.isArray(b.ticketImages) || b.ticketImages.length === 0) {
        alert("لا توجد صور تذاكر مرفقة لهذا الحجز.");
        return;
    }
    openTicketImageModal(b.ticketImages[0].dataUrl);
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

    const flightTime = parseSafeDate(goDateVal);
    if (!flightTime) {
        previewEl.innerText = "تاريخ غير صالح";
        return;
    }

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
            passengersList.push({ name, passport, phone });
        }
    });

    if (passengersList.length === 0) {
        alert("⚠️ يرجى التأكد من تعبئة حقول المسافر بشكل كامل وصحيح.");
        return;
    }

    const editId = document.getElementById('editId').value;
    const mergedImages = [...currentEditingImages, ...pendingTicketImages];

    const bookingData = {
        id: editId ? editId : 'FLT-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        passengers: passengersList,
        pnrCode: document.getElementById('pnrCode').value.trim().toUpperCase() || '---',
        airline: document.getElementById('airline').value.trim() || '---',
        route: document.getElementById('route').value.trim() || '---',
        tripType: document.getElementById('tripType').value,
        goDate: document.getElementById('goDate').value || '',
        returnDate: document.getElementById('returnDate').value || '',
        notes: document.getElementById('notes').value.trim() || '---',
        ticketImages: mergedImages,
        updatedAt: new Date().toISOString()
    };

    saveSingleBookingToCloud(bookingData).then(() => {
        document.getElementById('editId').value = '';
        document.getElementById('submitBtn').innerHTML = '<i class="fa-solid fa-floppy-disk"></i> حفظ بيانات الحجز والمزامنة السحابية';
        document.getElementById('flightForm').reset();
        document.getElementById('passengersListContainer').innerHTML = '';
        pendingTicketImages = [];
        currentEditingImages = [];
        renderTicketImagesPreview();
        addPassengerRow();
        selectTripType('one_way');
        alert("✅ تم حفظ الحجز وصور التذاكر في السحابة لجميع الأجهزة!");
    }).catch(() => {});
}

// ==========================================
// 6. محرك الإحصائيات القوي والدقيق 100%
// ==========================================
function getFlightStatus(b) {
    if (b.tripType === 'both_open') {
        return { code: 'open', label: '⏳ مفتوحة بالكامل', badge: 'badge-open' };
    }

    const now = new Date();
    const goTime = parseSafeDate(b.goDate);
    const returnTime = parseSafeDate(b.returnDate);

    if (goTime) {
        const diffHoursGo = (goTime - now) / (1000 * 60 * 60);
        if (diffHoursGo > 0 && diffHoursGo <= 48) {
            return { code: 'urgent', label: `⚠️ ذهاب خلال ${Math.ceil(diffHoursGo)} ساعة!`, badge: 'badge-urgent' };
        }
    }
    if (returnTime) {
        const diffHoursRet = (returnTime - now) / (1000 * 60 * 60);
        if (diffHoursRet > 0 && diffHoursRet <= 48) {
            return { code: 'urgent', label: `⚠️ عودة خلال ${Math.ceil(diffHoursRet)} ساعة!`, badge: 'badge-urgent' };
        }
    }

    if (b.tripType === 'go_fixed_return_open' && (!goTime || goTime > now)) {
        return { code: 'confirmed', label: '✅ رحلة مؤكدة (عودة مفتوحة)', badge: 'badge-ok' };
    }

    if (goTime && goTime > now) {
        return { code: 'confirmed', label: '✅ رحلة قادمة مؤكدة', badge: 'badge-ok' };
    }

    return { code: 'past', label: '✔️ تمت الرحلة', badge: 'badge-past' };
}

function updateStatisticsEngine() {
    let totalCount = bookings.length;
    let urgentCount = 0;
    let openCount = 0;
    let confirmedCount = 0;
    let urgentNames = [];

    bookings.forEach(b => {
        const status = getFlightStatus(b);
        if (status.code === 'urgent') {
            urgentCount++;
            const namesStr = b.passengers && Array.isArray(b.passengers) ? b.passengers.map(p => p.name).join('، ') : 'عميل';
            urgentNames.push(`${namesStr} (${status.label})`);
        } else if (status.code === 'open') {
            openCount++;
        } else if (status.code === 'confirmed' || status.code === 'past') {
            confirmedCount++;
        }
    });

    const statTotalEl = document.getElementById('statTotal');
    const statUrgentEl = document.getElementById('statUrgent');
    const statOpenEl = document.getElementById('statOpen');
    const statConfirmedEl = document.getElementById('statConfirmed');

    if (statTotalEl) statTotalEl.innerText = totalCount;
    if (statUrgentEl) statUrgentEl.innerText = urgentCount;
    if (statOpenEl) statOpenEl.innerText = openCount;
    if (statConfirmedEl) statConfirmedEl.innerText = confirmedCount;

    const banner = document.getElementById('urgentAlertBanner');
    if (urgentCount > 0) {
        if (banner) banner.classList.remove('hidden');
        const alertText = document.getElementById('urgentAlertText');
        if (alertText) {
            alertText.innerText = `⚠️ تنبيه عاجل: يوجد (${urgentCount}) حجوزات اقترب موعد رحلتهم خلال أقل من 48 ساعة! للمسافرين: [ ${urgentNames.join(' - ')} ]`;
        }
    } else {
        if (banner) banner.classList.add('hidden');
    }
}

// ==========================================
// 7. عرض الجدول والبحث وتصدير الـ PDF (بدون أيقونة الشخص + عرض صور التذاكر)
// ==========================================
function renderTable() {
    const tbody = document.getElementById('bookingsTableBody');
    if (!tbody) return;

    const searchInput = document.getElementById('searchInput');
    const statusFilter = document.getElementById('statusFilter');

    const search = searchInput ? searchInput.value.toLowerCase() : '';
    const filter = statusFilter ? statusFilter.value : 'all';

    tbody.innerHTML = '';

    bookings.forEach(b => {
        const status = getFlightStatus(b);
        if (filter !== 'all' && status.code !== filter) return;

        const passengersArr = b.passengers && Array.isArray(b.passengers) ? b.passengers : [];
        const allNames = passengersArr.map(p => `${p.name} ${p.passport} ${p.phone}`).join(' ');
        const matchText = `${allNames} ${b.pnrCode} ${b.route} ${b.airline}`.toLowerCase();
        if (!matchText.includes(search)) return;

        const goDateObj = parseSafeDate(b.goDate);
        const retDateObj = parseSafeDate(b.returnDate);

        const goFormatted = goDateObj ? goDateObj.toLocaleString('ar-YE', { dateStyle: 'short', timeStyle: 'short' }) : 'مفتوح ⏳';
        const retFormatted = b.tripType === 'one_way' ? '---' : (retDateObj ? retDateObj.toLocaleString('ar-YE', { dateStyle: 'short', timeStyle: 'short' }) : 'مفتوح ⏳');

        let passengersHtml = passengersArr.map(p => `
            <div style="margin-bottom: 4px;">
                <strong>${p.name}</strong><br>
                <small style="color:var(--royal-teal);">جواز: ${p.passport} | جوال: ${p.phone}</small>
            </div>
        `).join('<hr style="border:0; border-top:1px dashed #cbd5e1; margin:4px 0;">');

        const imagesArr = Array.isArray(b.ticketImages) ? b.ticketImages : [];
        const imagesThumbsHtml = imagesArr.length > 0
            ? `<div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:4px;">
                ${imagesArr.map(img => `<img src="${img.dataUrl}" alt="تذكرة" onclick="openTicketImageModal('${img.dataUrl}')" style="width:36px; height:36px; object-fit:cover; border-radius:4px; cursor:pointer; border:1px solid #cbd5e1;">`).join('')}
               </div>`
            : '';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${passengersHtml}${imagesThumbsHtml}</td>
            <td><span style="color:var(--royal-teal);font-weight:800;font-size:13px;">PNR: ${b.pnrCode}</span></td>
            <td>${b.airline}<br><small>${b.route}</small></td>
            <td>${tripTypeLabels[b.tripType] || 'ذهاب فقط'}</td>
            <td>ذهاب: ${goFormatted}<br>عودة: ${retFormatted}</td>
            <td><span class="badge ${status.badge}">${status.label}</span></td>
            <td class="no-print">
                <div class="action-btns">
                    ${imagesArr.length > 0 ? `<button class="btn-icon" title="عرض صور التذاكر (${imagesArr.length})" onclick="viewBookingImages('${b.id}')"><i class="fa-solid fa-image"></i></button>` : ''}
                    <button class="btn-icon btn-wa" title="إرسال واتساب للمجموعة" onclick="sendWhatsAppGroup('${b.id}')"><i class="fa-brands fa-whatsapp"></i></button>
                    <button class="btn-icon btn-gcal" title="إضافة تذكير قبل يومين لتقويم جوجل" onclick="addToGoogleCalendar('${b.id}')"><i class="fa-solid fa-calendar-plus"></i></button>
                    <button class="btn-icon btn-edit" title="تعديل" onclick="editBooking('${b.id}')"><i class="fa-solid fa-pen"></i></button>
                    <button class="btn-icon btn-del" title="حذف" onclick="deleteBooking('${b.id}')"><i class="fa-solid fa-trash"></i></button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function filterTable(statusCode) {
    const select = document.getElementById('statusFilter');
    if (select) select.value = statusCode;
    renderTable();
}

function exportToPDF() {
    const element = document.getElementById('pdfExportArea');
    if (!element) return;
    const opt = {
        margin:       10,
        filename:     `تقرير_حجوزات_الوصال_${new Date().toISOString().slice(0,10)}.pdf`,
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' }
    };
    document.querySelectorAll('.no-print').forEach(el => el.style.display = 'none');
    html2pdf().from(element).set(opt).save().then(() => {
        document.querySelectorAll('.no-print').forEach(el => el.style.display = '');
    });
}

function sendWhatsAppGroup(id) {
    const b = bookings.find(item => item.id === id);
    if (!b) return;
    const goDateObj = parseSafeDate(b.goDate);
    const goText = goDateObj ? goDateObj.toLocaleString('ar-YE', { dateStyle: 'full', timeStyle: 'short' }) : 'تذكرة مفتوحة';
    const passengersArr = b.passengers && Array.isArray(b.passengers) ? b.passengers : [];
    const namesStr = passengersArr.map(p => p.name).join('، ');
    const msg = `مرحباً بك/م *${namesStr}* ✈️\nنود تذكيركم من *مكتب الوصال للطيران* باقتراب موعد رحلتكم:\n\n📍 *خط السير:* ${b.route}\n🛫 *الطيران:* ${b.airline}\n🔖 *رقم الحجز:* ${b.pnrCode}\n📅 *موعد الرحلة:* ${goText}`;
    const firstPhone = passengersArr.length > 0 ? passengersArr[0].phone.replace(/[^0-9]/g, '') : '';
    window.open(`https://wa.me/${firstPhone}?text=${encodeURIComponent(msg)}`, '_blank');
}

function editBooking(id) {
    const b = bookings.find(item => item.id === id);
    if (!b) return;
    document.getElementById('editId').value = b.id;
    document.getElementById('pnrCode').value = b.pnrCode === '---' ? '' : b.pnrCode;
    document.getElementById('airline').value = b.airline === '---' ? '' : b.airline;
    document.getElementById('route').value = b.route === '---' ? '' : b.route;
    selectTripType(b.tripType);
    document.getElementById('goDate').value = b.goDate || '';
    document.getElementById('returnDate').value = b.returnDate || '';
    document.getElementById('notes').value = b.notes === '---' ? '' : b.notes;

    currentEditingImages = Array.isArray(b.ticketImages) ? [...b.ticketImages] : [];
    pendingTicketImages = [];
    renderTicketImagesPreview();

    const container = document.getElementById('passengersListContainer');
    container.innerHTML = '';
    const passengersArr = b.passengers && Array.isArray(b.passengers) ? b.passengers : [];
    passengersArr.forEach(p => {
        addPassengerRow(p.name, p.passport, p.phone);
    });

    updateSmartPreview();
    document.getElementById('submitBtn').innerHTML = '<i class="fa-solid fa-rotate"></i> تحديث بيانات الحجز الآن';
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function deleteBooking(id) {
    if (!confirm("هل أنت متأكد من حذف هذا الحجز من جميع الأجهزة؟")) return;
    if (!db) {
        alert("❌ لا يوجد اتصال بقاعدة البيانات السحابية Firebase!");
        return;
    }

    db.ref('bookings/' + id).remove()
        .then(() => {
            console.log("✅ تم الحذف من السحابة:", id);
        })
        .catch((err) => {
            alert("❌ فشل الحذف من السحابة: " + err.message);
        });
}

function addToGoogleCalendar(bookingId) {
    const b = bookings.find(item => item.id === bookingId);
    if (!b || !b.goDate) {
        alert("⚠️ لا يوجد تاريخ ذهاب محدد لهذه التذكرة.");
        return;
    }

    const flightDate = parseSafeDate(b.goDate);
    if (!flightDate) {
        alert("⚠️ صيغة تاريخ الرحلة غير صحيحة.");
        return;
    }

    const passengersArr = b.passengers && Array.isArray(b.passengers) ? b.passengers : [];
    const passengersNames = passengersArr.map(p => p.name).join('، ') || 'عميل';

    // ضبط التذكير قبل الرحلة بـ 48 ساعة (يومين) بالضبط
    const reminderStart = new Date(flightDate.getTime() - (48 * 60 * 60 * 1000));
    const reminderEnd = new Date(reminderStart.getTime() + (60 * 60 * 1000));
    const formatGCalDate = (date) => date.toISOString().replace(/-|:|\.\d\d\d/g, "");
    const flightTimeText = flightDate.toLocaleString('ar-YE', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    const title = encodeURIComponent(`تذكير (قبل يومين) رحلة: ${passengersNames} - ${b.route || ''}`);
    const details = encodeURIComponent(
        `⏰ موعد الرحلة الفعلي: ${flightTimeText}\n` +
        `✈️ شركة الطيران: ${b.airline || '---'}\n` +
        `🔖 رقم الحجز (PNR): ${b.pnrCode || '---'}\n` +
        `👥 المسافرين: ${passengersNames}\n` +
        `📝 ملاحظات: ${b.notes || '---'}`
    );
    const gCalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${formatGCalDate(reminderStart)}/${formatGCalDate(reminderEnd)}&details=${details}&location=${encodeURIComponent(b.route || '')}`;
    window.open(gCalUrl, '_blank');
}

function installAppPrompt() {
    alert("📲 التطبيق جاهز! انقر على قائمة المتصفح (النقاط الثلاث) واختر 'تثبيت التطبيق' أو 'Add to Home screen'.");
}

function requestNotificationPermission() {
    if ("Notification" in window) {
        Notification.requestPermission().then(perm => {
            if (perm === "granted") alert("✅ تم تفعيل الإشعارات بنجاح!");
        });
    }
}