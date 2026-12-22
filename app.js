const firebaseConfig = {
  apiKey: "AIzaSyC4lzwLpyLC6R-GqcJtoNk4k-sFmnzXnCg",
  authDomain: "moodstar-shein.firebaseapp.com",
  projectId: "moodstar-shein",
  storageBucket: "moodstar-shein.firebasestorage.app",
  messagingSenderId: "826256575469",
  appId: "1:826256575469:web:2e1254fe18af07d90a75e4"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

let currentUser = null;
let unsubscribeSnapshots = [];
let isApplyingCloudSnapshot = false;
let cloudSaveTimer = null;

function clearFirestoreListeners() {
  unsubscribeSnapshots.forEach(unsub => typeof unsub === 'function' && unsub());
  unsubscribeSnapshots = [];
}

document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');
  const btn = document.getElementById('loginSubmitBtn');

  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Entrando...';

  try {
    await auth.signInWithEmailAndPassword(email, password);
  } catch (err) {
    errEl.textContent = 'Correo o contraseña incorrectos.';
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
});

function logoutUser() {
  if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
  clearFirestoreListeners();
  currentUser = null;
  auth.signOut();
}

auth.onAuthStateChanged((user) => {
  const loginScreen = document.getElementById('loginScreen');
  if (user) {
    currentUser = user;
    loginScreen?.classList.add('hidden');
    subscribeToUserCloudData(user.uid);
  } else {
    currentUser = null;
    clearFirestoreListeners();
    loginScreen?.classList.remove('hidden');
  }
});

const DEFAULT_WEEKS = [
  '10 de diciembre al 17 de diciembre',
  '3 de diciembre al 9 de diciembre'
];

let weeks = JSON.parse(localStorage.getItem('modstar_weeks')) || [...DEFAULT_WEEKS];
let selectedWeek = localStorage.getItem('modstar_selected_week') || weeks[0];
let contacts = JSON.parse(localStorage.getItem('modstar_contacts')) || [];
let clients = JSON.parse(localStorage.getItem('modstar_clients')) || [];
let items = JSON.parse(localStorage.getItem('modstar_items')) || [];
let packageCapturesByWeek = JSON.parse(localStorage.getItem('modstar_package_captures')) || {};
let packageTextsByWeek = JSON.parse(localStorage.getItem('modstar_package_texts')) || {};
let currentTab = 'clients';
let stagedImages = [];
let stagedPkgCaptures = [];
let detectedMatches = [];

function normalizeLoadedState() {
  if (!Array.isArray(weeks) || weeks.length === 0) weeks = [...DEFAULT_WEEKS];
  if (!weeks.includes(selectedWeek)) selectedWeek = weeks[0];
  if (!Array.isArray(contacts)) contacts = [];
  if (!Array.isArray(clients)) clients = [];
  if (!Array.isArray(items)) items = [];
  if (!packageCapturesByWeek || typeof packageCapturesByWeek !== 'object') packageCapturesByWeek = {};
  if (!packageTextsByWeek || typeof packageTextsByWeek !== 'object') packageTextsByWeek = {};

  clients = clients.map(c => ({
    ...c,
    week: c.week || c.batch || selectedWeek,
    ordered: Boolean(c.ordered),
    deposit: Number(c.deposit) || 0
  }));

  items = items.map(i => {
    const owner = clients.find(c => c.id === i.clientId);
    return {
      ...i,
      week: i.week || (owner ? owner.week : selectedWeek),
      shippingType: i.shippingType || 'internacional',
      price: Number(i.price) || 0,
      ocrText: i.ocrText || ''
    };
  });
}

normalizeLoadedState();

function getUserStateDoc(uid, section) {
  return db.collection('users').doc(uid).collection('state').doc(section);
}

function subscribeToUserCloudData(uid) {
  clearFirestoreListeners();
  const sections = ['config', 'contacts', 'clients', 'items', 'packages'];

  sections.forEach((section) => {
    const unsub = getUserStateDoc(uid, section).onSnapshot((docSnap) => {
      if (!docSnap.exists) return;
      const data = docSnap.data() || {};
      isApplyingCloudSnapshot = true;
      try {
        if (section === 'config') {
          if (Array.isArray(data.weeks) && data.weeks.length) weeks = data.weeks;
          if (data.selectedWeek) selectedWeek = data.selectedWeek;
          localStorage.setItem('modstar_weeks', JSON.stringify(weeks));
          localStorage.setItem('modstar_selected_week', selectedWeek);
        } else if (section === 'contacts' && Array.isArray(data.list)) {
          contacts = data.list;
          localStorage.setItem('modstar_contacts', JSON.stringify(contacts));
        } else if (section === 'clients' && Array.isArray(data.list)) {
          clients = data.list;
          localStorage.setItem('modstar_clients', JSON.stringify(clients));
        } else if (section === 'items' && Array.isArray(data.list)) {
          items = data.list;
          localStorage.setItem('modstar_items', JSON.stringify(items));
        } else if (section === 'packages') {
          packageCapturesByWeek = data.capturesByWeek || {};
          packageTextsByWeek = data.textsByWeek || {};
          localStorage.setItem('modstar_package_captures', JSON.stringify(packageCapturesByWeek));
          localStorage.setItem('modstar_package_texts', JSON.stringify(packageTextsByWeek));
        }

        normalizeLoadedState();
        renderWeekSelect();
        renderContactsDatalist();
        renderApp();
      } finally {
        isApplyingCloudSnapshot = false;
      }
    }, (err) => {
      console.error(`Error escuchando ${section} en Firestore:`, err);
    });

    unsubscribeSnapshots.push(unsub);
  });
}

async function syncStateToFirestore() {
  if (!currentUser || isApplyingCloudSnapshot) return;
  const uid = currentUser.uid;
  try {
    await Promise.all([
      getUserStateDoc(uid, 'config').set({ weeks, selectedWeek }, { merge: true }),
      getUserStateDoc(uid, 'contacts').set({ list: contacts }),
      getUserStateDoc(uid, 'clients').set({ list: clients }),
      getUserStateDoc(uid, 'items').set({ list: items }),
      getUserStateDoc(uid, 'packages').set({
        capturesByWeek: packageCapturesByWeek,
        textsByWeek: packageTextsByWeek
      })
    ]);
  } catch (err) {
    console.error('Error guardando en Firestore:', err);
  }
}

function persistData() {
  normalizeLoadedState();
  localStorage.setItem('modstar_weeks', JSON.stringify(weeks));
  localStorage.setItem('modstar_selected_week', selectedWeek);
  localStorage.setItem('modstar_contacts', JSON.stringify(contacts));
  localStorage.setItem('modstar_clients', JSON.stringify(clients));
  localStorage.setItem('modstar_items', JSON.stringify(items));
  localStorage.setItem('modstar_package_captures', JSON.stringify(packageCapturesByWeek));
  localStorage.setItem('modstar_package_texts', JSON.stringify(packageTextsByWeek));

  renderWeekSelect();
  renderContactsDatalist();
  renderApp();

  if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
  cloudSaveTimer = setTimeout(() => {
    syncStateToFirestore();
  }, 250);
}

function renderWeekSelect() {
  const select = document.getElementById('weekSelect');
  if (!select) return;
  select.innerHTML = weeks.map(w => `<option value="${escapeHtml(w)}" ${w === selectedWeek ? 'selected' : ''}>${escapeHtml(w)}</option>`).join('');
}

function renderContactsDatalist() {
  const dl = document.getElementById('savedContactsDatalist');
  if (!dl) return;
  dl.innerHTML = contacts.map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.phone || '')}</option>`).join('');
}

function changeSelectedWeek(weekName) {
  selectedWeek = weekName;
  localStorage.setItem('modstar_selected_week', selectedWeek);
  detectedMatches = [];
  renderApp();
  if (currentUser && !isApplyingCloudSnapshot) {
    getUserStateDoc(currentUser.uid, 'config').set({ selectedWeek }, { merge: true }).catch(() => {});
  }
}

function createNewWeek() {
  const input = prompt('Nombre o rango de la nueva semana (ej. 18 de diciembre al 24 de diciembre):');
  if (!input || !input.trim()) return;
  const cleanWeek = input.trim();
  if (!weeks.includes(cleanWeek)) weeks.unshift(cleanWeek);
  selectedWeek = cleanWeek;
  persistData();
}

function renameCurrentWeek() {
  const input = prompt('Nuevo nombre para la semana actual:', selectedWeek);
  if (!input || !input.trim()) return;
  const newName = input.trim();
  if (newName === selectedWeek) return;
  if (weeks.includes(newName)) {
    alert('Ya existe una semana con ese nombre.');
    return;
  }

  const oldName = selectedWeek;
  weeks = weeks.map(w => w === oldName ? newName : w);
  clients.forEach(c => { if (c.week === oldName) c.week = newName; });
  items.forEach(i => { if (i.week === oldName) i.week = newName; });
  if (packageCapturesByWeek[oldName]) {
    packageCapturesByWeek[newName] = packageCapturesByWeek[oldName];
    delete packageCapturesByWeek[oldName];
  }
  if (packageTextsByWeek[oldName]) {
    packageTextsByWeek[newName] = packageTextsByWeek[oldName];
    delete packageTextsByWeek[oldName];
  }
  selectedWeek = newName;
  persistData();
}

function deleteCurrentWeek() {
  if (weeks.length <= 1) {
    alert('Debe quedar al menos una semana en la app.');
    return;
  }
  if (!confirm(`¿Eliminar la semana "${selectedWeek}" y todos sus pedidos/paquetes?`)) return;
  const oldName = selectedWeek;
  weeks = weeks.filter(w => w !== oldName);
  clients = clients.filter(c => c.week !== oldName);
  items = items.filter(i => i.week !== oldName);
  delete packageCapturesByWeek[oldName];
  delete packageTextsByWeek[oldName];
  selectedWeek = weeks[0];
  detectedMatches = [];
  persistData();
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadDemoData() {
  if (clients.length > 0 && !confirm('¿Quieres reemplazar los datos actuales con el ejemplo?')) return;

  weeks = ['10 de diciembre al 17 de diciembre', '3 de diciembre al 9 de diciembre'];
  selectedWeek = weeks[0];
  contacts = [
    { id: 'ct1', name: 'Juanita López', phone: '4421234567' },
    { id: 'ct2', name: 'Carla Mendoza', phone: '4429876543' }
  ];
  clients = [
    { id: 'c1', name: 'Juanita López', phone: '4421234567', deposit: 100, week: weeks[0], ordered: false },
    { id: 'c2', name: 'Carla Mendoza', phone: '4429876543', deposit: 200, week: weeks[0], ordered: false }
  ];
  items = [
    {
      id: 'i1', clientId: 'c1', week: weeks[0], shippingType: 'internacional',
      desc: 'Fashionable boutique clothing — Sudadera casual con capucha',
      ocrText: 'Fashionable boutique clothing Sudadera casual con c',
      price: 297.53, packageCode: 'SIN GUÍA', status: 'pendiente',
      image: 'https://placehold.co/400x480/78350f/fde68a?text=LEON+%24297.53'
    },
    {
      id: 'i2', clientId: 'c2', week: weeks[0], shippingType: 'nacional',
      desc: 'Prenda nacional', ocrText: '', price: 390,
      packageCode: 'BOLSA-NAC', status: 'en_camino',
      image: 'https://placehold.co/400x480/064e3b/a7f3d0?text=NAC+%24390'
    }
  ];
  packageCapturesByWeek[weeks[0]] = {};
  packageTextsByWeek[weeks[0]] = {};
  detectedMatches = [];
  persistData();
}

// --- OCR bajo demanda con Tesseract.js ---
function extractPriceFromText(text) {
  const mxnMatch = text.match(/MXN\s*\$?\s*(\d{1,4}(?:[.,]\d{1,2})?)/i);
  if (mxnMatch) return mxnMatch[1].replace(',', '.');
  const dollarMatch = text.match(/\$\s*(\d{1,4}(?:[.,]\d{1,2})?)/);
  if (dollarMatch) return dollarMatch[1].replace(',', '.');
  return '';
}

async function runOcrOnStagedImage(tmpId) {
  const target = stagedImages.find(i => i.id === tmpId);
  if (!target || typeof Tesseract === 'undefined') return;

  target.ocrStatus = 'Leyendo precio y texto...';
  renderBatchPreviews();

  try {
    const res = await Tesseract.recognize(target.dataUrl, 'spa+eng');
    const rawText = (res?.data?.text || '').replace(/\s+/g, ' ').trim();
    const detectedPrice = extractPriceFromText(rawText);

    target.ocrText = rawText;
    if (detectedPrice && !target.price) {
      target.price = detectedPrice;
    }

    if (!target.desc) {
      target.desc = rawText.slice(0, 55);
    }

    target.ocrStatus = detectedPrice ? `✅ Precio detectado: $${detectedPrice}` : 'Texto leído (escribe el precio)';
  } catch (err) {
    target.ocrStatus = 'No se pudo leer automático';
  }

  renderBatchPreviews();
  recalcModalTotals();
}

// --- Limpiador automático de texto copiado de Shein Web ---
function parseSheinRawText(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0);

  const alreadyClean = lines.every(l => l.includes('|') && /\$\d/.test(l));
  if (lines.length > 0 && alreadyClean) {
    return lines;
  }

  const ignorePatterns = [
    /^internacional$/i,
    /^envío nacional/i,
    /^envio nacional/i,
    /^store trend logo$/i,
    /^entrega\s*\d/i,
    /d[ií]as laborales/i,
    /^productos\s+cantidad/i,
    /^enviado$/i,
    /^entregado$/i,
    /^periodo de devoluci[oó]n/i,
    /^no cumple con los requisitos/i,
    /^\d+\s+sku:/i,
    /^sku:/i,
    /^\d+\s+art[ií]culos?$/i
  ];

  const isIgnored = (l) => ignorePatterns.some(rx => rx.test(l));
  const isVariant = (l) => l.includes(' / ') && l.length < 60;
  const isPrice = (l) => /^\$?\s*MXN\s*\d/i.test(l) || /^\$\d/.test(l);
  const isBrand = (l) => l.length <= 35 && !l.includes(',') && !isVariant(l) && !isPrice(l);

  const itemsFound = [];
  let currentBrand = '';
  let currentDesc = '';
  let currentVariant = '';
  let currentPrices = [];

  function flushItem() {
    if (currentDesc) {
      const brandPrefix = currentBrand ? `${currentBrand} - ` : '';
      const variantPart = currentVariant ? ` | ${currentVariant}` : '';
      const pricePart = currentPrices.length > 0 ? ` | $${currentPrices[0]}` : '';
      itemsFound.push(`${brandPrefix}${currentDesc}${variantPart}${pricePart}`);
    }
    currentDesc = '';
    currentVariant = '';
    currentPrices = [];
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^internacional$/i.test(line)) {
      flushItem();
      currentBrand = '';
      continue;
    }

    if (isIgnored(line)) {
      if (/^periodo de devoluci[oó]n/i.test(line)) {
        flushItem();
      }
      continue;
    }

    if (isPrice(line)) {
      const m = line.match(/(\d{1,5}(?:[.,]\d{1,2})?)/);
      if (m) currentPrices.push(m[1].replace(',', '.'));
      continue;
    }

    if (isVariant(line)) {
      currentVariant = line;
      continue;
    }

    if (!currentDesc && isBrand(line) && !currentBrand) {
      currentBrand = line;
      continue;
    }

    if (currentDesc && line === currentDesc) {
      continue;
    }

    if (currentDesc && (currentVariant || currentPrices.length > 0)) {
      flushItem();
    }

    if (!currentDesc) {
      currentDesc = line;
    }
  }

  flushItem();
  return itemsFound;
}

function autoCleanPackageTextarea() {
  const ta = document.getElementById('pkgTextListInput');
  const status = document.getElementById('pkgCleanStatus');
  if (!ta) return;

  const raw = ta.value.trim();
  if (!raw) {
    if (status) status.textContent = 'Primero pega el texto copiado de Shein Web.';
    return;
  }

  const parsed = parseSheinRawText(raw) || [];
  const policyNoisePattern = /(no se pueden devolver ni cambiar|pol[ií]tica de devoluciones|periodo de devoluci[oó]n|tiempo de devoluci[oó]n|categor[ií]as especiales)/i;

  const cleaned = parsed.filter(line => {
    const text = String(line || '').trim();
    if (!text) return false;
    // Extrae lo que va antes del precio " | $MXN..." si existe
    const titlePart = text.split(/\s*\|\s*\$?MXN/i)[0].trim();
    if (!titlePart) return false;
    if (policyNoisePattern.test(titlePart)) return false;
    // Evita líneas sueltas que sean solo un precio o solo una marca sin descripción real
    if (/^\$?MXN\s*\d/i.test(titlePart)) return false;
    return true;
  });

  if (cleaned.length === 0) {
    if (status) status.textContent = 'No se detectaron prendas en el texto pegado.';
    return;
  }

  ta.value = cleaned.join('\n');
  if (status) {
    status.innerHTML = `<span class="text-emerald-300 font-bold">✅ ¡Listo! ${cleaned.length} prendas limpiadas automáticamente.</span>`;
  }
}

// --- Detección de prendas por TEXTO + COLOR/FOTO ---
function computeColorFingerprint(imgElement, sx = 0, sy = 0, sw = null, sh = null) {
  const width = sw || imgElement.naturalWidth || imgElement.width;
  const height = sh || imgElement.naturalHeight || imgElement.height;
  if (!width || !height) return null;

  const canvas = document.createElement('canvas');
  canvas.width = 6;
  canvas.height = 6;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(imgElement, sx, sy, width, height, 0, 0, 6, 6);
  const data = ctx.getImageData(0, 0, 6, 6).data;
  const vec = [];
  for (let i = 0; i < data.length; i += 4) vec.push(data[i], data[i + 1], data[i + 2]);
  return vec;
}

function similarityScore(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
  let diffSum = 0;
  for (let i = 0; i < vecA.length; i++) diffSum += Math.abs(vecA[i] - vecB[i]);
  return Math.max(0, Math.round((1 - diffSum / (vecA.length * 255)) * 100));
}

function loadImageObj(src) {
  return new Promise((resolve) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = src;
  });
}

function computeTextMatchScore(itemText, pkgLines) {
  const normItem = normalizeText(itemText);
  if (!normItem || normItem.length < 4) return { score: 0, line: '' };
  const words = normItem.split(' ').filter(w => w.length >= 4 && !['shein', 'para', 'con', 'color', 'casi', 'agotado', 'mxn', 'black', 'friday', 'envio', 'nacional', 'internacional'].includes(w));
  if (words.length === 0) return { score: 0, line: '' };

  let bestScore = 0;
  let bestLine = '';

  pkgLines.forEach(line => {
    const normLine = normalizeText(line);
    if (normLine.length < 4) return;
    let hits = 0;
    words.forEach(w => { if (normLine.includes(w)) hits++; });
    const score = Math.round((hits / Math.min(words.length, 5)) * 100);
    if (score > bestScore) {
      bestScore = Math.min(99, score);
      bestLine = line;
    }
  });

  return { score: bestScore, line: bestLine };
}

async function detectMatchingItemsForPackage(packageCode) {
  const weekPkgCaptures = (packageCapturesByWeek[selectedWeek] && packageCapturesByWeek[selectedWeek][packageCode]) || [];
  const rawPkgText = (packageTextsByWeek[selectedWeek] && packageTextsByWeek[selectedWeek][packageCode]) || '';
  const pkgLines = rawPkgText.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 2);

  if (weekPkgCaptures.length === 0 && pkgLines.length === 0) {
    detectedMatches = [];
    renderApp();
    return;
  }

  const candidateItems = items.filter(
    i => i.week === selectedWeek && i.shippingType !== 'nacional' && (!i.packageCode || i.packageCode === 'SIN GUÍA')
  );

  if (candidateItems.length === 0) {
    detectedMatches = [];
    renderApp();
    return;
  }

  const patchList = [];
  for (const capSrc of weekPkgCaptures) {
    const capImg = await loadImageObj(capSrc);
    if (!capImg) continue;
    const w = capImg.naturalWidth || capImg.width;
    const h = capImg.naturalHeight || capImg.height;
    const cols = 4, rows = 3;
    const cellW = Math.floor(w / cols);
    const cellH = Math.floor(h / rows);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = c * cellW, py = r * cellH;
        const pc = document.createElement('canvas');
        pc.width = 96; pc.height = 96;
        pc.getContext('2d').drawImage(capImg, px, py, cellW, cellH, 0, 0, 96, 96);
        patchList.push({
          patchDataUrl: pc.toDataURL('image/jpeg', 0.7),
          vec: computeColorFingerprint(capImg, px, py, cellW, cellH)
        });
      }
    }
  }

  const matches = [];
  for (const item of candidateItems) {
    const combinedText = `${item.desc || ''} ${item.ocrText || ''}`.trim();
    const textRes = pkgLines.length > 0 ? computeTextMatchScore(combinedText, pkgLines) : { score: 0, line: '' };

    let imgScore = 0;
    let bestPatch = null;
    if (patchList.length > 0) {
      const itemImg = await loadImageObj(item.image);
      if (itemImg) {
        const iw = itemImg.naturalWidth || itemImg.width;
        const ih = itemImg.naturalHeight || itemImg.height;
        const itemVec = computeColorFingerprint(itemImg, Math.floor(iw * 0.1), Math.floor(ih * 0.1), Math.floor(iw * 0.8), Math.floor(ih * 0.65));
        for (const p of patchList) {
          const s = similarityScore(itemVec, p.vec);
          if (s > imgScore) { imgScore = s; bestPatch = p.patchDataUrl; }
        }
      }
    }

    const bestScore = Math.max(textRes.score, imgScore);
    const method = textRes.score >= imgScore && textRes.score >= 40 ? 'TEXTO' : 'FOTO';

    if (bestScore >= 40) {
      const owner = clients.find(c => c.id === item.clientId);
      matches.push({
        itemId: item.id,
        clientName: owner ? owner.name : 'Clienta',
        itemImage: item.image,
        patchImage: bestPatch,
        matchedLine: textRes.line,
        method,
        packageCode,
        score: bestScore
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  detectedMatches = matches;
  renderApp();
}

function confirmDetectedMatch(itemId, packageCode) {
  const item = items.find(i => i.id === itemId);
  if (!item) return;
  item.packageCode = packageCode;
  if (item.status === 'pendiente') item.status = 'en_camino';
  detectedMatches = detectedMatches.filter(m => m.itemId !== itemId);
  persistData();
}

function openPackageScanModal(preselectedCode = '') {
  stagedPkgCaptures = [];
  document.getElementById('scanPackageCode').value = preselectedCode;
  document.getElementById('pkgTextListInput').value = (packageTextsByWeek[selectedWeek] && packageTextsByWeek[selectedWeek][preselectedCode]) || '';
  const status = document.getElementById('pkgCleanStatus');
  if (status) status.innerHTML = 'Al darle a <b>"Limpiar automático"</b> o a <b>"Guardar y Detectar Prendas"</b>, quita todo el relleno y deja 1 línea limpia por prenda.';
  renderPkgStagedCaptures();
  openModal('packageScanModal');
}

function handlePackageCapturesFiles(fileList) {
  Array.from(fileList).forEach(file => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const im = new Image();
      im.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_W = 640;
        const scale = im.width > MAX_W ? MAX_W / im.width : 1;
        canvas.width = im.width * scale;
        canvas.height = im.height * scale;
        canvas.getContext('2d').drawImage(im, 0, 0, canvas.width, canvas.height);
        stagedPkgCaptures.push(canvas.toDataURL('image/jpeg', 0.75));
        renderPkgStagedCaptures();
      };
      im.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
  document.getElementById('pkgCapturesInput').value = '';
}

function renderPkgStagedCaptures() {
  const grid = document.getElementById('pkgStagedCapturesGrid');
  if (!grid) return;
  grid.innerHTML = stagedPkgCaptures.map((src, i) => `
    <div class="relative rounded-xl overflow-hidden border border-slate-700 bg-slate-950 aspect-[3/4]">
      <img src="${src}" class="w-full h-full object-cover" />
      <span class="absolute top-1 left-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/80 text-cyan-300">Cap #${i + 1}</span>
      <button type="button" onclick="stagedPkgCaptures.splice(${i},1); renderPkgStagedCaptures();"
        class="absolute top-1 right-1 w-5 h-5 rounded-full bg-red-600 text-white text-xs font-bold">×</button>
    </div>
  `).join('');
}

async function savePackageDataAndDetect() {
  const code = document.getElementById('scanPackageCode').value.trim().toUpperCase();
  if (!code) {
    alert('Escribe la terminación o código del paquete (ej. 2985).');
    return;
  }

  const rawTextVal = document.getElementById('pkgTextListInput').value.trim();
  const cleanedLines = rawTextVal ? parseSheinRawText(rawTextVal) : [];
  const textVal = cleanedLines.length > 0 ? cleanedLines.join('\n') : rawTextVal;

  if (!textVal && stagedPkgCaptures.length === 0) {
    alert('Pega la lista de texto o sube al menos una captura del paquete.');
    return;
  }

  if (!packageTextsByWeek[selectedWeek]) packageTextsByWeek[selectedWeek] = {};
  if (textVal) packageTextsByWeek[selectedWeek][code] = textVal;

  if (!packageCapturesByWeek[selectedWeek]) packageCapturesByWeek[selectedWeek] = {};
  if (!packageCapturesByWeek[selectedWeek][code]) packageCapturesByWeek[selectedWeek][code] = [];
  if (stagedPkgCaptures.length > 0) {
    packageCapturesByWeek[selectedWeek][code].push(...stagedPkgCaptures);
  }

  stagedPkgCaptures = [];
  closeModal('packageScanModal');
  persistData();
  await detectMatchingItemsForPackage(code);
}

// --- Editar Clienta ---
function openEditClientModal(clientId) {
  const c = clients.find(cl => cl.id === clientId);
  if (!c) return;
  document.getElementById('editClientId').value = c.id;
  document.getElementById('editClientName').value = c.name;
  document.getElementById('editClientPhone').value = c.phone || '';
  document.getElementById('editClientDeposit').value = c.deposit || 0;
  document.getElementById('editClientWeek').innerHTML = weeks.map(w =>
    `<option value="${escapeHtml(w)}" ${w === c.week ? 'selected' : ''}>${escapeHtml(w)}</option>`
  ).join('');
  openModal('editClientModal');
}

function saveClientEdits(e) {
  e.preventDefault();
  const id = document.getElementById('editClientId').value;
  const c = clients.find(cl => cl.id === id);
  if (!c) return;
  c.name = document.getElementById('editClientName').value.trim() || c.name;
  c.phone = document.getElementById('editClientPhone').value.replace(/\D/g, '');
  c.deposit = parseFloat(document.getElementById('editClientDeposit').value) || 0;
  const newWeek = document.getElementById('editClientWeek').value;
  if (newWeek && newWeek !== c.week) {
    c.week = newWeek;
    items.forEach(i => { if (i.clientId === c.id) i.week = newWeek; });
  }
  closeModal('editClientModal');
  persistData();
}

// --- Editar Prenda Individual ---
function openEditItemModal(itemId) {
  const item = items.find(i => i.id === itemId);
  if (!item) return;
  document.getElementById('editItemId').value = item.id;
  document.getElementById('editItemDesc').value = item.desc || '';
  document.getElementById('editItemPrice').value = item.price || 0;
  document.getElementById('editItemShipping').value = item.shippingType || 'internacional';
  document.getElementById('editItemPkg').value = item.packageCode === 'BOLSA-NAC' ? '' : (item.packageCode || '');
  openModal('editItemModal');
}

function saveItemEdits(e) {
  e.preventDefault();
  const id = document.getElementById('editItemId').value;
  const item = items.find(i => i.id === id);
  if (!item) return;
  item.desc = document.getElementById('editItemDesc').value.trim();
  item.price = parseFloat(document.getElementById('editItemPrice').value) || 0;
  item.shippingType = document.getElementById('editItemShipping').value;
  if (item.shippingType === 'nacional') {
    item.packageCode = 'BOLSA-NAC';
  } else {
    item.packageCode = document.getElementById('editItemPkg').value.trim().toUpperCase() || 'SIN GUÍA';
    if (item.packageCode !== 'SIN GUÍA' && item.status === 'pendiente') item.status = 'en_camino';
  }
  closeModal('editItemModal');
  persistData();
}

// --- Contactos y Pedidos ---
function saveContact(e) {
  e.preventDefault();
  const name = document.getElementById('contactName').value.trim();
  const phone = document.getElementById('contactPhone').value.replace(/\D/g, '');
  if (!name) return;
  const existingIdx = contacts.findIndex(c => c.name.toLowerCase() === name.toLowerCase());
  if (existingIdx >= 0) contacts[existingIdx].phone = phone || contacts[existingIdx].phone;
  else contacts.unshift({ id: 'ct_' + Date.now(), name, phone });
  e.target.reset();
  closeModal('contactModal');
  persistData();
}

function handleOrderClientInput(value) {
  const clean = value.trim().toLowerCase();
  const phoneInput = document.getElementById('orderClientPhone');
  const box = document.getElementById('contactSuggestions');
  const exactContact = contacts.find(c => c.name.toLowerCase() === clean);
  if (exactContact && exactContact.phone) phoneInput.value = exactContact.phone;
  const existingWeekOrder = clients.find(c => c.week === selectedWeek && c.name.toLowerCase() === clean);
  if (existingWeekOrder && document.getElementById('orderDepositInput').value === '') {
    document.getElementById('orderDepositInput').value = existingWeekOrder.deposit || '';
  }
  if (!clean) { box.classList.add('hidden'); recalcModalTotals(); return; }
  const matches = contacts.filter(c => c.name.toLowerCase().includes(clean)).slice(0, 6);
  if (matches.length === 0) { box.classList.add('hidden'); recalcModalTotals(); return; }
  box.innerHTML = matches.map(c => `
    <button type="button" onclick="selectContactSuggestion('${escapeHtml(c.name)}', '${escapeHtml(c.phone || '')}')"
      class="w-full text-left px-3.5 py-2 hover:bg-cyan-500/15 flex items-center justify-between text-xs border-b border-slate-800/70 last:border-b-0">
      <span class="font-bold text-white">${escapeHtml(c.name)}</span>
      <span class="text-cyan-400 font-mono">${escapeHtml(c.phone || 'Sin tel.')}</span>
    </button>
  `).join('');
  box.classList.remove('hidden');
  recalcModalTotals();
}

function selectContactSuggestion(name, phone) {
  document.getElementById('orderClientInput').value = name;
  document.getElementById('orderClientPhone').value = phone;
  document.getElementById('contactSuggestions').classList.add('hidden');
  const existingWeekOrder = clients.find(c => c.week === selectedWeek && c.name.toLowerCase() === name.toLowerCase());
  if (existingWeekOrder) document.getElementById('orderDepositInput').value = existingWeekOrder.deposit || '';
  recalcModalTotals();
}

function recalcModalTotals() {
  const clientName = (document.getElementById('orderClientInput')?.value || '').trim().toLowerCase();
  const existingOrder = clients.find(c => c.week === selectedWeek && c.name.toLowerCase() === clientName);
  const previousSum = existingOrder
    ? items.filter(i => i.clientId === existingOrder.id).reduce((acc, i) => acc + (parseFloat(i.price) || 0), 0)
    : 0;
  const stagedSum = stagedImages.reduce((acc, img) => acc + (parseFloat(img.price) || 0), 0);
  const total = previousSum + stagedSum;
  const deposit = parseFloat(document.getElementById('orderDepositInput')?.value) || 0;
  const balance = Math.max(0, total - deposit);

  const bar = document.getElementById('modalTotalsBar');
  if (bar) {
    if (total > 0 || deposit > 0) bar.classList.remove('hidden');
    else bar.classList.add('hidden');
  }
  const totalEl = document.getElementById('modalAutoTotal');
  const balEl = document.getElementById('modalAutoBalance');
  if (totalEl) totalEl.textContent = `$${total.toFixed(2)}`;
  if (balEl) balEl.textContent = `$${balance.toFixed(2)}`;
}

function togglePackageInputByType() {
  const type = document.getElementById('batchShippingType').value;
  const wrapper = document.getElementById('batchPackageWrapper');
  if (type === 'nacional') {
    wrapper.classList.add('opacity-40', 'pointer-events-none');
    document.getElementById('batchPackageCode').value = '';
  } else {
    wrapper.classList.remove('opacity-40', 'pointer-events-none');
  }
}

function openLightbox(imageSrc, caption) {
  document.getElementById('lightboxImage').src = imageSrc;
  document.getElementById('lightboxCaption').textContent = caption;
  document.getElementById('lightboxModal').classList.remove('hidden');
}

function toggleOrderedStatus(clientId) {
  const client = clients.find(c => c.id === clientId);
  if (!client) return;
  client.ordered = !client.ordered;
  persistData();
}

function togglePackageArrival(packageCode) {
  const pkgItems = items.filter(
    i => i.week === selectedWeek && i.shippingType === 'internacional' && (i.packageCode || 'SIN GUÍA') === packageCode
  );
  if (pkgItems.length === 0) return;
  const allReceived = pkgItems.every(i => i.status === 'recibido');
  const targetStatus = allReceived ? 'en_camino' : 'recibido';
  const nowIso = new Date().toISOString();

  pkgItems.forEach(item => {
    item.status = targetStatus;
    item.receivedAt = targetStatus === 'recibido' ? (item.receivedAt || nowIso) : null;
  });
  persistData();
}

function openModal(modalId, preselectedClientId = null) {
  if (modalId === 'orderModal') {
    document.getElementById('orderClientInput').value = '';
    document.getElementById('orderClientPhone').value = '';
    document.getElementById('orderDepositInput').value = '';
    document.getElementById('batchPackageCode').value = '';
    document.getElementById('batchShippingType').value = 'internacional';
    document.getElementById('contactSuggestions').classList.add('hidden');
    togglePackageInputByType();
    clearBatchImages();
    if (preselectedClientId) {
      const targetClient = clients.find(c => c.id === preselectedClientId);
      if (targetClient) {
        document.getElementById('orderClientInput').value = targetClient.name;
        document.getElementById('orderClientPhone').value = targetClient.phone || '';
        document.getElementById('orderDepositInput').value = targetClient.deposit || '';
      }
    }
    recalcModalTotals();
  }
  document.getElementById(modalId).classList.remove('hidden');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.add('hidden');
}

window.addEventListener('paste', (e) => {
  const modal = document.getElementById('orderModal');
  if (modal.classList.contains('hidden')) return;
  const clipboardItems = e.clipboardData?.items;
  if (!clipboardItems) return;
  const files = [];
  for (let item of clipboardItems) {
    if (item.type.indexOf('image') !== -1) {
      const blob = item.getAsFile();
      if (blob) files.push(blob);
    }
  }
  if (files.length > 0) handleMultipleFiles(files);
});

function handleDropFiles(event) {
  event.preventDefault();
  event.currentTarget.classList.remove('border-cyan-400', 'bg-cyan-500/5');
  if (event.dataTransfer?.files?.length) handleMultipleFiles(event.dataTransfer.files);
}

function handleMultipleFiles(fileList) {
  Array.from(fileList).forEach(file => {
    if (!file.type.startsWith('image/')) return;
    compressAndStageImage(file);
  });
  document.getElementById('fileInput').value = '';
}

function compressAndStageImage(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const MAX_WIDTH = 640;
      const scale = img.width > MAX_WIDTH ? MAX_WIDTH / img.width : 1;
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const base64 = canvas.toDataURL('image/jpeg', 0.78);
      const tmpId = 'tmp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      stagedImages.push({
        id: tmpId,
        dataUrl: base64,
        price: '',
        desc: '',
        ocrText: '',
        ocrStatus: 'Foto lista (toca "Leer OCR" si quieres detectar precio)'
      });
      renderBatchPreviews();
      recalcModalTotals();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function updateStagedField(tmpId, field, val) {
  const img = stagedImages.find(i => i.id === tmpId);
  if (!img) return;
  img[field] = val;
  if (field === 'price') recalcModalTotals();
}

function removeStagedImage(tmpId) {
  stagedImages = stagedImages.filter(img => img.id !== tmpId);
  renderBatchPreviews();
  recalcModalTotals();
}

function clearBatchImages() {
  stagedImages = [];
  renderBatchPreviews();
  recalcModalTotals();
}

function renderBatchPreviews() {
  const section = document.getElementById('batchPreviewSection');
  const grid = document.getElementById('batchPreviewGrid');
  const label = document.getElementById('batchCountLabel');

  if (stagedImages.length === 0) {
    section.classList.add('hidden');
    grid.innerHTML = '';
    return;
  }

  section.classList.remove('hidden');
  label.textContent = `${stagedImages.length} ${stagedImages.length === 1 ? 'captura lista' : 'capturas listas'}`;

  grid.innerHTML = stagedImages.map((img, idx) => `
    <div class="rounded-xl overflow-hidden border border-slate-700 bg-slate-950 flex gap-2.5 p-2 relative">
      <div class="relative w-20 h-24 rounded-lg overflow-hidden bg-slate-900 shrink-0">
        <img src="${img.dataUrl}" class="w-full h-full object-cover" />
        <span class="absolute top-1 left-1 text-[9px] font-bold px-1 py-0.5 rounded bg-black/80 text-cyan-300">#${idx + 1}</span>
      </div>
      <div class="flex-1 space-y-1.5 min-w-0 pr-5">
        <div class="flex items-center justify-between gap-1">
          <p class="text-[10px] font-semibold text-cyan-300 truncate">${escapeHtml(img.ocrStatus || '')}</p>
          <button type="button" onclick="runOcrOnStagedImage('${img.id}')"
            class="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 font-bold shrink-0">
            Leer OCR
          </button>
        </div>
        <input type="text" value="${escapeHtml(img.desc)}" oninput="updateStagedField('${img.id}', 'desc', this.value)"
          placeholder="Marca / prenda"
          class="w-full bg-slate-900 border border-slate-700 focus:border-cyan-400 rounded-lg px-2 py-1 text-[11px] text-white outline-none" />
        <input type="number" min="0" step="any" value="${escapeHtml(img.price)}" oninput="updateStagedField('${img.id}', 'price', this.value)"
          placeholder="Precio $"
          class="w-full bg-slate-900 border border-emerald-500/40 focus:border-emerald-400 rounded-lg px-2 py-1 text-xs text-emerald-300 font-bold outline-none" />
      </div>
      <button type="button" onclick="removeStagedImage('${img.id}')"
        class="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-red-600/90 text-white flex items-center justify-center text-xs font-bold">×</button>
    </div>
  `).join('');
}

function saveOrderWithCaptures(e) {
  e.preventDefault();
  const rawName = document.getElementById('orderClientInput').value.trim();
  if (!rawName) return;
  if (stagedImages.length === 0) { alert('Sube o pega al menos una captura.'); return; }

  const rawPhone = document.getElementById('orderClientPhone').value.replace(/\D/g, '');
  const depositVal = parseFloat(document.getElementById('orderDepositInput').value) || 0;
  const shippingType = document.getElementById('batchShippingType').value;
  const pkgInput = document.getElementById('batchPackageCode').value.trim().toUpperCase();
  const packageCode = shippingType === 'nacional' ? 'BOLSA-NAC' : (pkgInput || 'SIN GUÍA');
  const initialStatus = shippingType === 'nacional' || pkgInput ? 'en_camino' : 'pendiente';

  const contactIdx = contacts.findIndex(c => c.name.toLowerCase() === rawName.toLowerCase());
  if (contactIdx >= 0) { if (rawPhone) contacts[contactIdx].phone = rawPhone; }
  else contacts.unshift({ id: 'ct_' + Date.now(), name: rawName, phone: rawPhone });

  let orderClient = clients.find(c => c.week === selectedWeek && c.name.toLowerCase() === rawName.toLowerCase());
  if (!orderClient) {
    orderClient = { id: 'c_' + Date.now(), name: rawName, phone: rawPhone, deposit: depositVal, week: selectedWeek, ordered: false };
    clients.unshift(orderClient);
  } else {
    if (rawPhone) orderClient.phone = rawPhone;
    if (document.getElementById('orderDepositInput').value !== '') orderClient.deposit = depositVal;
  }

  const existingCount = items.filter(i => i.clientId === orderClient.id).length;

  stagedImages.forEach((imgObj, index) => {
    items.push({
      id: 'i_' + Date.now() + '_' + index,
      clientId: orderClient.id,
      week: selectedWeek,
      shippingType,
      desc: imgObj.desc || `Prenda #${existingCount + index + 1}`,
      ocrText: imgObj.ocrText || '',
      price: parseFloat(imgObj.price) || 0,
      packageCode,
      status: initialStatus,
      image: imgObj.dataUrl
    });
  });

  e.target.reset();
  clearBatchImages();
  closeModal('orderModal');
  persistData();
}

function formatReceivedDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }) + ' · ' + d.toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit'
  });
}

function toggleItemStatus(itemId) {
  const item = items.find(i => i.id === itemId);
  if (!item) return;
  const isNowReceived = item.status !== 'recibido';
  item.status = isNowReceived ? 'recibido' : 'en_camino';
  item.receivedAt = isNowReceived ? new Date().toISOString() : null;
  persistData();
}

function toggleItemShippingType(itemId) {
  const item = items.find(i => i.id === itemId);
  if (!item) return;

  if (item.shippingType === 'nacional') {
    item.shippingType = 'internacional';
    if (item.packageCode === 'BOLSA-NAC') {
      item.packageCode = 'SIN GUÍA';
    }
  } else {
    item.shippingType = 'nacional';
    item.packageCode = 'BOLSA-NAC';
  }
  persistData();
}

function deleteItem(itemId) {
  if (!confirm('¿Eliminar esta prenda del pedido?')) return;
  items = items.filter(i => i.id !== itemId);
  persistData();
}

function deleteClient(clientId) {
  if (!confirm('¿Eliminar este pedido y todas sus prendas?')) return;
  clients = clients.filter(c => c.id !== clientId);
  items = items.filter(i => i.clientId !== clientId);
  persistData();
}

function switchTab(tab) {
  currentTab = tab;
  const tabClients = document.getElementById('tabClients');
  const tabPackages = document.getElementById('tabPackages');
  if (tab === 'clients') {
    tabClients.className = 'flex-1 md:flex-none px-4 py-2 rounded-lg text-sm font-semibold transition flex items-center justify-center gap-2 bg-cyan-500/15 text-cyan-400 border border-cyan-500/30';
    tabPackages.className = 'flex-1 md:flex-none px-4 py-2 rounded-lg text-sm font-semibold transition flex items-center justify-center gap-2 text-slate-400 hover:text-white';
  } else {
    tabPackages.className = 'flex-1 md:flex-none px-4 py-2 rounded-lg text-sm font-semibold transition flex items-center justify-center gap-2 bg-cyan-500/15 text-cyan-400 border border-cyan-500/30';
    tabClients.className = 'flex-1 md:flex-none px-4 py-2 rounded-lg text-sm font-semibold transition flex items-center justify-center gap-2 text-slate-400 hover:text-white';
  }
  renderApp();
}

function getWhatsAppLink(client, clientItems, balance) {
  const phone = client.phone ? `521${client.phone}` : '';
  const balanceLine = balance > 0 ? `%0A💰 *Total pendiente por liquidar:* $${balance.toFixed(2)} MXN` : '';
  const msg = `¡Hola ${client.name}! 👋 Buen día.%0A%0ATe escribimos de *MOODSTAR SHEIN* ✨ para avisarte que tu pedido de *${clientItems.length} prendas* (semana *${client.week}*) *ya llegó completo* 🛍️.${balanceLine}%0A%0A¡Cuando gustes pasar por él aquí te esperamos!`;
  return `https://wa.me/${phone}?text=${msg}`;
}

function getClientVisualState(client, clientItems) {
  const receivedCount = clientItems.filter(i => i.status === 'recibido').length;
  const totalCount = clientItems.length;
  const isComplete = totalCount > 0 && receivedCount === totalCount;
  const isOrdered = Boolean(client.ordered);

  if (isComplete && !isOrdered) return { key: 'complete_pending_order', label: `¡PEDIDO COMPLETO! (${receivedCount}/${totalCount})`, badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40', cardClass: 'border-emerald-500/45 shadow-lg shadow-emerald-500/5', barClass: 'bg-emerald-400', isComplete, isOrdered, receivedCount, totalCount };
  if (!isComplete && !isOrdered) return { key: 'incomplete_pending_order', label: `Incompleto (${receivedCount}/${totalCount})`, badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40', cardClass: 'border-amber-500/35', barClass: 'bg-amber-400', isComplete, isOrdered, receivedCount, totalCount };
  if (isComplete && isOrdered) return { key: 'complete_ordered', label: `Completo + Ordenado (${receivedCount}/${totalCount})`, badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/40', cardClass: 'border-sky-500/40 opacity-90', barClass: 'bg-sky-400', isComplete, isOrdered, receivedCount, totalCount };
  return { key: 'incomplete_ordered', label: `Incompleto + Ordenado (${receivedCount}/${totalCount})`, badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/40', cardClass: 'border-orange-500/40 opacity-90', barClass: 'bg-orange-400', isComplete, isOrdered, receivedCount, totalCount };
}

function renderKPIs() {
  const weekClients = clients.filter(c => c.week === selectedWeek);
  const weekItems = items.filter(i => i.week === selectedWeek);
  const totalClients = weekClients.length;
  const totalItems = weekItems.length;
  const receivedItems = weekItems.filter(i => i.status === 'recibido').length;
  const intlCodes = new Set([
    ...weekItems.filter(i => i.shippingType === 'internacional').map(i => i.packageCode).filter(c => c && c !== 'SIN GUÍA'),
    ...Object.keys(packageCapturesByWeek[selectedWeek] || {}),
    ...Object.keys(packageTextsByWeek[selectedWeek] || {})
  ]);

  let readyClientsCount = 0;
  weekClients.forEach(c => {
    const cItems = weekItems.filter(i => i.clientId === c.id);
    if (cItems.length > 0 && cItems.every(i => i.status === 'recibido')) readyClientsCount++;
  });

  document.getElementById('kpiContainer').innerHTML = `
    <div class="bg-cardbg p-4 rounded-2xl border border-slate-800 flex items-center gap-3.5">
      <div class="p-3 rounded-xl bg-cyan-500/10 text-cyan-400"><i data-lucide="shopping-bag" class="w-5 h-5"></i></div>
      <div><p class="text-xs text-slate-400">Pedidos en Semana</p><p class="text-xl font-extrabold text-white">${totalClients}</p></div>
    </div>
    <div class="bg-cardbg p-4 rounded-2xl border border-slate-800 flex items-center gap-3.5">
      <div class="p-3 rounded-xl bg-emerald-500/10 text-emerald-400"><i data-lucide="check-circle-2" class="w-5 h-5"></i></div>
      <div><p class="text-xs text-slate-400">Pedidos Completos</p><p class="text-xl font-extrabold text-emerald-400">${readyClientsCount} <span class="text-xs font-normal text-slate-500">/ ${totalClients}</span></p></div>
    </div>
    <div class="bg-cardbg p-4 rounded-2xl border border-slate-800 flex items-center gap-3.5">
      <div class="p-3 rounded-xl bg-purple-500/10 text-purple-400"><i data-lucide="images" class="w-5 h-5"></i></div>
      <div><p class="text-xs text-slate-400">Prendas Recibidas</p><p class="text-xl font-extrabold text-white">${receivedItems} <span class="text-xs font-normal text-slate-500">/ ${totalItems}</span></p></div>
    </div>
    <div class="bg-cardbg p-4 rounded-2xl border border-slate-800 flex items-center gap-3.5">
      <div class="p-3 rounded-xl bg-amber-500/10 text-amber-400"><i data-lucide="package" class="w-5 h-5"></i></div>
      <div><p class="text-xs text-slate-400">Paquetes Int. Shein</p><p class="text-xl font-extrabold text-amber-400">${intlCodes.size}</p></div>
    </div>
  `;
}

function renderItemCard(item, clientName, idx) {
  const isNacional = item.shippingType === 'nacional';
  const priceLabel = item.price > 0 ? `$${Number(item.price).toFixed(2)}` : '';
  const receivedBadge = item.status === 'recibido' && item.receivedAt
    ? `<p class="text-[10px] text-emerald-300/90 text-center font-medium">📅 ${escapeHtml(formatReceivedDate(item.receivedAt))}</p>`
    : '';

  return `
    <div class="rounded-xl bg-slate-950 border ${
      item.status === 'recibido' ? 'border-emerald-500/50' : (isNacional ? 'border-purple-500/35' : 'border-slate-800')
    } overflow-hidden flex flex-col relative group">
      <div onclick="openLightbox('${item.image}', '${escapeHtml(clientName)} — ${escapeHtml(item.desc || ('Prenda #' + (idx + 1)))}')"
        class="relative aspect-[4/5] bg-slate-900 cursor-zoom-in overflow-hidden">
        <img src="${item.image}" alt="Prenda ${idx + 1}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
        <span class="absolute top-1.5 left-1.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md ${
          isNacional ? 'bg-purple-600/90 text-white' : 'bg-black/75 text-cyan-200'
        }">${isNacional ? '🇲🇽 NAC' : '🌐 INT'} #${idx + 1}</span>
        ${priceLabel ? `
          <span class="absolute bottom-1.5 left-1.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-black/80 text-emerald-300 border border-emerald-500/30">${priceLabel}</span>
        ` : ''}
      </div>

      <div class="p-2 space-y-1.5 bg-slate-950">
        <div class="flex items-center justify-between gap-1">
          <span class="text-[10px] text-slate-300 truncate">${escapeHtml(item.desc || '')}</span>
          <button type="button" onclick="openEditItemModal('${item.id}')" title="Editar prenda"
            class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 shrink-0">✏️</button>
        </div>

        <button type="button" onclick="toggleItemShippingType('${item.id}')" title="Cambiar entre Internacional y Nacional"
          class="w-full text-[11px] font-bold py-1 rounded-md border transition ${
            isNacional
              ? 'bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border-purple-500/30'
              : 'bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border-sky-500/30'
          }">
          ${isNacional ? '🇲🇽 Nacional (Cambiar a Int.)' : '🌐 Internacional (Cambiar a Nac.)'}
        </button>

        ${isNacional
          ? `<div class="w-full text-[11px] font-bold px-2 py-1 rounded-md bg-purple-500/10 text-purple-200/80 border border-purple-500/20 text-center">Bolsa individual</div>`
          : `<button type="button" onclick="openEditItemModal('${item.id}')"
               class="w-full text-[11px] font-bold px-2 py-1 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25 flex items-center justify-center gap-1">
               <i data-lucide="package" class="w-3 h-3"></i> Paq: ${escapeHtml(item.packageCode)}
             </button>`
        }

        <button type="button" onclick="toggleItemStatus('${item.id}')"
          class="w-full text-[11px] font-bold py-1 rounded-md transition ${
            item.status === 'recibido' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }">${item.status === 'recibido' ? '✅ Recibida' : '🚚 Pendiente'}</button>
        ${receivedBadge}
      </div>

      <button type="button" onclick="deleteItem('${item.id}')" title="Eliminar prenda"
        class="opacity-0 group-hover:opacity-100 absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-red-600/90 text-white flex items-center justify-center text-xs font-bold transition">×</button>
    </div>
  `;
}

function renderApp() {
  renderKPIs();
  const container = document.getElementById('mainContent');
  if (!container) return;
  const query = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('statusFilter')?.value || 'all';
  const weekClients = clients.filter(c => c.week === selectedWeek);

  if (currentTab === 'clients') {
    if (weekClients.length === 0) {
      container.innerHTML = `
        <div class="text-center py-16 bg-cardbg/50 rounded-2xl border border-dashed border-slate-800 space-y-3">
          <i data-lucide="calendar-x" class="w-12 h-12 text-slate-600 mx-auto"></i>
          <h3 class="text-lg font-bold text-slate-300">Sin pedidos en "${escapeHtml(selectedWeek)}"</h3>
          <p class="text-sm text-slate-500 max-w-md mx-auto">Agrega un pedido con <b>"+ Pedido"</b> o presiona <b>"Cargar Ejemplo"</b>.</p>
        </div>
      `;
      if (typeof lucide !== 'undefined') lucide.createIcons();
      return;
    }
    renderClientsView(container, weekClients, query, statusFilter);
  } else {
    renderPackagesView(container, weekClients, query);
  }
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function renderClientsView(container, weekClients, query, statusFilter) {
  const weekItems = items.filter(i => i.week === selectedWeek);
  const sortedClients = [...weekClients].sort((a, b) => Number(Boolean(a.ordered)) - Number(Boolean(b.ordered)));
  let html = '';

  sortedClients.forEach(client => {
    const clientItems = weekItems.filter(i => i.clientId === client.id);
    const intlItems = clientItems.filter(i => i.shippingType !== 'nacional');
    const nationalItems = clientItems.filter(i => i.shippingType === 'nacional');
    const state = getClientVisualState(client, clientItems);

    if (statusFilter !== 'all' && state.key !== statusFilter) return;

    const matchesClient = client.name.toLowerCase().includes(query);
    const matchesItem = clientItems.some(i =>
      (i.packageCode || '').toLowerCase().includes(query) ||
      (i.desc || '').toLowerCase().includes(query) ||
      (i.ocrText || '').toLowerCase().includes(query)
    );
    if (query && !matchesClient && !matchesItem) return;

    const autoTotal = clientItems.reduce((sum, i) => sum + (Number(i.price) || 0), 0);
    const deposit = Number(client.deposit) || 0;
    const balance = Math.max(0, autoTotal - deposit);
    const progressPct = state.totalCount > 0 ? Math.round((state.receivedCount / state.totalCount) * 100) : 0;

    html += `
      <div class="bg-cardbg rounded-2xl border ${state.cardClass} overflow-hidden transition">
        <div class="p-4 md:p-5 bg-slate-900/60 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2.5">
              <h2 class="text-lg font-bold text-white">${escapeHtml(client.name)}</h2>
              <span class="text-xs font-bold px-2.5 py-0.5 rounded-full border flex items-center gap-1 ${state.badgeClass}">${state.label}</span>
              <span class="text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">🌐 ${intlItems.length} Int.</span>
              <span class="text-xs px-2.5 py-0.5 rounded-full bg-purple-500/10 text-purple-300 border border-purple-500/20">🇲🇽 ${nationalItems.length} Nac.</span>
            </div>
            <div class="flex flex-wrap items-center gap-4 text-xs text-slate-400">
              <span>Total (auto): <strong class="text-cyan-300 text-sm">$${autoTotal.toFixed(2)}</strong></span>
              <span>Anticipo: <strong class="text-slate-200">$${deposit.toFixed(2)}</strong></span>
              <span>Resta por pagar: <strong class="text-amber-300 text-sm">$${balance.toFixed(2)}</strong></span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="openEditClientModal('${client.id}')"
              class="px-3 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition flex items-center gap-1.5">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Editar / Anticipo
            </button>
            <button type="button" onclick="openModal('orderModal', '${client.id}')"
              class="px-3 py-2 rounded-xl text-xs font-bold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition flex items-center gap-1.5">
              <i data-lucide="image-plus" class="w-4 h-4"></i> + Capturas
            </button>
            <button type="button" onclick="toggleOrderedStatus('${client.id}')"
              class="px-3.5 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                client.ordered
                  ? (state.isComplete ? 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border-sky-400/50' : 'bg-orange-500/20 hover:bg-orange-500/30 text-orange-200 border-orange-400/50')
                  : 'bg-slate-800 hover:bg-slate-700 text-cyan-300 border-slate-700'
              }">
              <i data-lucide="${client.ordered ? 'check-square' : 'package-plus'}" class="w-4 h-4"></i>
              ${client.ordered ? 'Ordenado (Quitar)' : 'Pedido Ordenado'}
            </button>
            <a href="${getWhatsAppLink(client, clientItems, balance)}" target="_blank"
              class="px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
                state.isComplete ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/20' : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
              }">
              <i data-lucide="message-circle" class="w-4 h-4"></i> ${state.isComplete ? 'Avisar Completo' : 'WhatsApp'}
            </a>
            <button type="button" onclick="deleteClient('${client.id}')" title="Eliminar pedido" class="p-2 rounded-xl bg-slate-800/60 hover:bg-red-500/20 text-slate-400 hover:text-red-400 transition">
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          </div>
        </div>

        <div class="w-full bg-slate-950 h-1.5"><div class="h-1.5 transition-all duration-500 ${state.barClass}" style="width: ${progressPct}%"></div></div>

        <div class="p-4 md:p-5 space-y-5">
          <div class="grid grid-cols-1 ${nationalItems.length > 0 ? 'xl:grid-cols-3' : 'xl:grid-cols-1'} gap-5">
            <div class="${nationalItems.length > 0 ? 'xl:col-span-2' : 'xl:col-span-1'} space-y-2.5">
              <div class="flex items-center justify-between border-b border-slate-800/80 pb-1.5">
                <span class="text-xs font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                  <i data-lucide="globe" class="w-3.5 h-3.5"></i> Internacionales — Por Paquete Shein (${intlItems.length})
                </span>
              </div>
              ${intlItems.length === 0
                ? `<p class="text-xs text-slate-500 italic py-2">Sin prendas internacionales en este pedido.</p>`
                : `<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">${intlItems.map((item, idx) => renderItemCard(item, client.name, idx)).join('')}</div>`
              }
            </div>
            ${nationalItems.length > 0 ? `
              <div class="xl:col-span-1 space-y-2.5 xl:border-l xl:border-slate-800 xl:pl-5">
                <div class="flex items-center justify-between border-b border-purple-500/25 pb-1.5">
                  <span class="text-xs font-bold uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                    <i data-lucide="zap" class="w-3.5 h-3.5"></i> Nacionales — Bolsa Individual (${nationalItems.length})
                  </span>
                </div>
                <div class="grid grid-cols-2 gap-3">${nationalItems.map((item, idx) => renderItemCard(item, client.name, idx)).join('')}</div>
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  });

  container.innerHTML = html || `<p class="text-center text-slate-500 py-10">No se encontraron resultados con ese filtro en esta semana.</p>`;
}

function renderPackagesView(container, weekClients, query) {
  const intlItems = items.filter(i => i.week === selectedWeek && i.shippingType !== 'nacional');
  const weekCapturesMap = packageCapturesByWeek[selectedWeek] || {};
  const weekTextsMap = packageTextsByWeek[selectedWeek] || {};
  const packagesMap = {};

  intlItems.forEach(item => {
    const code = item.packageCode || 'SIN GUÍA';
    if (!packagesMap[code]) packagesMap[code] = [];
    packagesMap[code].push(item);
  });
  Object.keys(weekCapturesMap).forEach(code => { if (!packagesMap[code]) packagesMap[code] = []; });
  Object.keys(weekTextsMap).forEach(code => { if (!packagesMap[code]) packagesMap[code] = []; });

  const filteredCodes = Object.keys(packagesMap).filter(code => {
    if (!query) return true;
    const rawText = (weekTextsMap[code] || '').toLowerCase();
    return code.toLowerCase().includes(query) || rawText.includes(query);
  });

  const headerActionHtml = `
    <div class="flex flex-wrap items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
      <div>
        <h2 class="text-sm font-bold text-white flex items-center gap-2">
          <i data-lucide="scan-search" class="w-4 h-4 text-cyan-400"></i> Paquetes Internacionales — Fotos y Texto de Shein (${escapeHtml(selectedWeek)})
        </h2>
        <p class="text-xs text-slate-400">Pega todo lo que copias de Shein Web (se limpia solo) y/o sube las capturas del paquete.</p>
      </div>
      <button type="button" onclick="openPackageScanModal('')"
        class="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-xs font-bold transition flex items-center gap-1.5">
        <i data-lucide="package-plus" class="w-4 h-4"></i> Cargar Paquete (Fotos / Texto)
      </button>
    </div>
  `;

  let matchesBannerHtml = '';
  if (detectedMatches.length > 0) {
    matchesBannerHtml = `
      <div class="bg-cardbg border border-cyan-500/50 rounded-2xl p-5 space-y-3 shadow-lg shadow-cyan-500/10">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-base font-bold text-cyan-300 flex items-center gap-2">
              <i data-lucide="sparkles" class="w-5 h-5"></i> Coincidencias Detectadas
            </h3>
            <p class="text-xs text-slate-400">Confirma con un clic para asignar la prenda al paquete.</p>
          </div>
          <button type="button" onclick="detectedMatches = []; renderApp();" class="text-xs text-slate-400 hover:text-white">Ocultar</button>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          ${detectedMatches.map(m => `
            <div class="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2.5">
              <div class="flex items-center gap-2.5 min-w-0">
                <img src="${m.itemImage}" class="w-12 h-14 object-cover rounded-lg border border-slate-700 shrink-0" />
                <div class="min-w-0">
                  <p class="text-xs font-extrabold text-white truncate">👤 ${escapeHtml(m.clientName)}</p>
                  <p class="text-[11px] text-cyan-300 font-bold">Paq. ${escapeHtml(m.packageCode)} · ${m.score}% (${m.method})</p>
                  ${m.matchedLine ? `<p class="text-[10px] text-emerald-300 truncate">${escapeHtml(m.matchedLine)}</p>` : ''}
                </div>
              </div>
              <button type="button" onclick="confirmDetectedMatch('${m.itemId}', '${escapeHtml(m.packageCode)}')"
                class="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold shrink-0">Asignar</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  if (filteredCodes.length === 0) {
    container.innerHTML = headerActionHtml + matchesBannerHtml + `
      <div class="text-center py-14 bg-cardbg/50 rounded-2xl border border-dashed border-slate-800 space-y-2">
        <i data-lucide="package" class="w-10 h-10 text-slate-600 mx-auto"></i>
        <p class="text-sm font-semibold text-slate-300">No hay paquetes registrados en esta semana</p>
        <p class="text-xs text-slate-500">Pulsa <b>"Cargar Paquete (Fotos / Texto)"</b> para empezar.</p>
      </div>
    `;
    return;
  }

  const detailsHtml = filteredCodes.map(code => {
    const pkgItems = packagesMap[code];
    const capList = weekCapturesMap[code] || [];
    const hasText = Boolean(weekTextsMap[code]);
    const receivedInPkg = pkgItems.filter(i => i.status === 'recibido').length;
    const allReceived = pkgItems.length > 0 && receivedInPkg === pkgItems.length;

    return `
      <div class="bg-cardbg rounded-2xl border ${allReceived ? 'border-emerald-500/30' : 'border-slate-800'} overflow-hidden">
        <div class="p-4 bg-slate-900/80 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl ${allReceived ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'} border flex items-center justify-center font-extrabold text-sm">
              #${escapeHtml(code.slice(-4))}
            </div>
            <div>
              <h3 class="text-base font-bold text-white">Paquete: <span class="${allReceived ? 'text-emerald-400' : 'text-cyan-400'}">${escapeHtml(code)}</span></h3>
              <p class="text-xs text-slate-400">${capList.length} foto(s) · ${hasText ? 'Con lista de texto' : 'Sin texto'} · ${receivedInPkg}/${pkgItems.length} recibidas</p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="openPackageScanModal('${escapeHtml(code)}')"
              class="px-3 py-2 rounded-xl text-xs font-bold bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 border border-purple-500/30 transition flex items-center gap-1.5">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Editar Fotos / Texto
            </button>
            ${(capList.length > 0 || hasText) ? `
              <button type="button" onclick="detectMatchingItemsForPackage('${escapeHtml(code)}')"
                class="px-3 py-2 rounded-xl text-xs font-bold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition flex items-center gap-1.5">
                <i data-lucide="scan" class="w-3.5 h-3.5"></i> Detectar Prendas
              </button>
            ` : ''}
            ${pkgItems.length > 0 ? `
              <button type="button" onclick="togglePackageArrival('${escapeHtml(code)}')"
                class="px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                  allReceived ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'neon-btn text-slate-950'
                }">
                <i data-lucide="${allReceived ? 'check-square' : 'package-check'}" class="w-4 h-4"></i>
                ${allReceived ? 'Llegó (Desmarcar)' : 'Marcar Llegado'}
              </button>
            ` : ''}
          </div>
        </div>

        <div class="p-4 space-y-4">
          ${capList.length > 0 ? `
            <div class="flex gap-2.5 overflow-x-auto pb-2">
              ${capList.map((src, idx) => `
                <img src="${src}" onclick="openLightbox('${src}', 'Paquete ${escapeHtml(code)} — Captura #${idx + 1}')"
                  class="h-28 w-auto rounded-xl border border-slate-700 cursor-zoom-in shrink-0 object-cover" />
              `).join('')}
            </div>
          ` : ''}

${pkgItems.length > 0 ? `
            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              ${pkgItems.map(item => {
                const owner = weekClients.find(c => c.id === item.clientId);
                return `
                  <div class="rounded-xl bg-slate-950 border ${item.status === 'recibido' ? 'border-emerald-500/40' : 'border-slate-800'} overflow-hidden flex flex-col">
                    <div onclick="openLightbox('${item.image}', '${owner ? escapeHtml(owner.name) : 'Sin asignar'} — Paq. ${escapeHtml(code)}')"
                      class="relative aspect-[4/5] bg-slate-900 cursor-zoom-in overflow-hidden">
                      <img src="${item.image}" class="w-full h-full object-cover" />
                      <span class="absolute top-1.5 left-1.5 text-[10px] font-bold px-2 py-0.5 rounded bg-purple-600/90 text-white">
                        👤 ${owner ? escapeHtml(owner.name) : 'Sin asignar'}
                      </span>
                    </div>
                    <div class="p-2 text-center text-[11px] font-bold ${
                      item.status === 'recibido' ? 'text-emerald-300 bg-emerald-500/10' : 'text-amber-300 bg-slate-900'
                    }">${item.status === 'recibido' ? '✅ Recibida' : '🚚 Pendiente'}</div>
                    ${item.status === 'recibido' && item.receivedAt
                      ? `<div class="px-2 pb-1.5 text-[10px] text-emerald-300/90 text-center bg-emerald-500/10">📅 ${escapeHtml(formatReceivedDate(item.receivedAt))}</div>`
                      : ''}
                  </div>
                `;
              }).join('')}
            </div>
          ` : `<p class="text-xs text-slate-500 italic">Aún no hay prendas asignadas a este paquete.</p>`}
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = headerActionHtml + matchesBannerHtml + detailsHtml;
}

renderWeekSelect();
renderContactsDatalist();
renderApp();