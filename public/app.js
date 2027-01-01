// ═══════════════════════════════════════════════════════════════
// تكامل Supabase والمصادقة (Google Sign-In)
// ═══════════════════════════════════════════════════════════════
const SUPABASE_URL = 'https://gmddkphzgjufnkaoppie.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdtZGRrcGh6Z2p1Zm5rYW9wcGllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI4OTQ2NDAsImV4cCI6MjEwODQ3MDY0MH0.Kg_0Fp4skPokoTS5ilOBPhUEKhuNz-pG2qE88C24INo';

let supabaseClient = null;
let currentAuthUser = null;

// X ولينكدإن: خاصان بصاحب المنصة، والسيرفر يتحقق من جلسة الدخول قبل قبولهما
const OWNER_EMAIL = 'raslan.meet@gmail.com';
const LOCAL_PLATFORM_LABELS = { twitter: '𝕏 تويتر', linkedin: '💼 لينكدإن' };
const isOwnerUser = () => currentAuthUser?.email === OWNER_EMAIL;

function applyOwnerPlatforms() {
    const show = isOwnerUser();
    document.querySelectorAll('.owner-only-platform').forEach(el => { el.style.display = show ? '' : 'none'; });
    if (!show) {
        ['plat-twitter', 'plat-linkedin', 'plat-youtube'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.checked = false;
        });
    }
}

async function authHeaders() {
    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
    } catch (e) {
        return {};
    }
}

const LOCAL_ACCOUNT_STATUS = {
    connected: '✅ متصل',
    connecting: '⏳ جاري الربط... لو فُتحت نافذة Chrome على جهازك، سجّل دخولك ثم اقفلها',
    blocked: '🔐 يحتاج تحققًا على جهازك',
    error: '❌ لم يكتمل الربط',
    off: 'غير متصل'
};

function renderLocalAccounts(data) {
    document.querySelectorAll('[data-local-platform]').forEach(row => {
        const plat = row.dataset.localPlatform;
        const acc = data.accounts[plat] || {};
        row.querySelector('.local-account-status').textContent = [LOCAL_ACCOUNT_STATUS[acc.status] || LOCAL_ACCOUNT_STATUS.off, acc.name, acc.error].filter(Boolean).join(' — ');
    });
    const li = data.requests.linkedin || {};
    const url = document.getElementById('liCompanyUrl');
    const name = document.getElementById('liPageName');
    if (!url.value && li.companyUrl) url.value = li.companyUrl;
    if (!name.value && li.pageName) name.value = li.pageName;
    const online = data.seenAt && Date.now() - new Date(data.seenAt) < 12 * 60 * 1000;
    document.getElementById('localBotSeen').textContent = online ? '🟢 البوت على جهازك يعمل' : '🔴 البوت على جهازك غير متصل الآن';
}

async function localAccountsRequest(body) {
    const res = await fetch('/api/local-social', {
        method: body ? 'POST' : 'GET',
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(await authHeaders()) },
        body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message);
    renderLocalAccounts(data);
}

// ربط Google Drive لكل حساب: يُستخدم فقط للفيديوهات الأكبر من حد Cloudinary
async function refreshDriveStatus() {
    const label = document.getElementById('driveStatus');
    if (!label) return;
    let st = {};
    try {
        st = await (await fetch('/api/drive/status', { headers: await authHeaders() })).json();
    } catch (e) {
        st = { error: 'تعذر فحص الربط الآن.' };
    }
    label.textContent = st.linked
        ? `✅ حساب Drive: ${st.email}${st.free === null ? '' : ` — المتاح ${(st.free / 1073741824).toFixed(1)} جيجا${st.free < 2 * 1073741824 ? ' ⚠️ المساحة قليلة، اربط حسابًا به مساحة أكبر' : ''}`}`
        : (st.error ? '❌ ' + st.error : 'غير متصل');
    document.getElementById('btnDriveConnect').textContent = st.linked ? '🔄 تغيير حساب Drive' : '🔗 ربط Google Drive';
    document.getElementById('btnDriveDisconnect').style.display = st.linked ? '' : 'none';
}

document.addEventListener('click', async e => {
    const btn = e.target.closest('#btnDriveConnect, #btnDriveDisconnect');
    if (!btn) return;
    const connect = btn.id === 'btnDriveConnect';
    if (!connect && !confirm('الفيديوهات الكبيرة المجدولة من Drive قد لا تُنشر بعد فصله. هل تريد الفصل؟')) return;
    btn.disabled = true;
    try {
        const res = await fetch('/api/drive/' + (connect ? 'connect' : 'disconnect'), { method: 'POST', headers: await authHeaders() });
        const data = await res.json();
        if (!data.success) throw new Error(data.message);
        if (connect) location.href = data.url;
        else await refreshDriveStatus();
    } catch (err) {
        document.getElementById('driveStatus').textContent = '❌ ' + err.message;
    } finally {
        btn.disabled = false;
    }
});

window.addEventListener('load', () => {
    const result = new URLSearchParams(location.search).get('drive');
    if (!result) return;
    history.replaceState(null, '', location.pathname);
    showAlert(result === 'linked' ? '✅ تم ربط Google Drive. الفيديوهات الأكبر من 100 ميجا ستُرفع إليه بجودتها الأصلية.' : '❌ لم يكتمل ربط Google Drive، حاول مرة ثانية من الإعدادات.', result === 'linked' ? 'success' : 'error');
});

// بيانات فيديو يوتيوب: نفس الحقول في إنشاء المنشور وفي تعديل المجدول
const YT_CATEGORIES = { 22: 'أشخاص ومدونات', 27: 'تعليم', 28: 'علوم وتكنولوجيا', 26: 'إرشادات وأسلوب حياة', 24: 'ترفيه', 25: 'أخبار وسياسة', 1: 'أفلام ورسوم متحركة', 10: 'موسيقى', 20: 'ألعاب', 17: 'رياضة', 19: 'سفر وأحداث', 23: 'كوميديا', 2: 'سيارات ومركبات', 15: 'حيوانات أليفة', 29: 'منظمات غير ربحية' };
const ytFieldsHtml = withChannel => `
    ${withChannel ? '<label class="wide">القناة<select class="form-select" data-yt="channelId"></select></label>' : ''}
    <label class="wide">عنوان الفيديو<input type="text" class="form-select" data-yt="title" maxlength="100" placeholder="لو فاضي: أول سطر من نص المنشور"></label>
    <label class="wide">وصف الفيديو<textarea class="form-select" data-yt="description" rows="4" placeholder="لو فاضي: نص المنشور"></textarea></label>
    <label class="wide">الهاشتاجات<input type="text" class="form-select" data-yt="hashtags" placeholder="#تسويق #مشاريع"></label>
    <label class="wide">الكلمات المفتاحية (افصل بينها بفاصلة)<input type="text" class="form-select" data-yt="tags" placeholder="تسويق رقمي، إدارة صفحات، إعلانات"></label>
    <label>التصنيف<select class="form-select" data-yt="category">${Object.entries(YT_CATEGORIES).sort((a, b) => (b[0] === '22') - (a[0] === '22')).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>
    <label>من يشاهده<select class="form-select" data-yt="privacy"><option value="public">عام للجميع</option><option value="unlisted">لمن معه الرابط</option><option value="private">خاص بي</option></select></label>
    <span class="format-hint">الهاشتاجات تظهر في آخر الوصف. الكلمات المفتاحية للبحث ولا تظهر للمشاهد. الفيديو يُرفع على أنه غير مخصص للأطفال.</span>`;
const readYtFields = root => Object.fromEntries([...root.querySelectorAll('[data-yt]')].map(el => [el.dataset.yt, el.value.trim()]));
function fillYtFields(root, data = {}) {
    const defaults = { category: '22', privacy: 'public' };
    root.querySelectorAll('[data-yt]').forEach(el => { el.value = data[el.dataset.yt] || defaults[el.dataset.yt] || ''; });
}

let youtubeChannels = [];
const ytChannelName = c => c.title + (c.handle ? ` (${c.handle})` : '');
// القناة المحفوظة في منشور تبقى ظاهرة حتى لو فُصلت، فلا يتحول الفيديو لقناة أخرى بدون علمك
function fillYtChannels(select, chosen) {
    const list = youtubeChannels.map(c => new Option((c.error ? '⚠️ ' : '') + ytChannelName(c), c.id));
    if (chosen && !youtubeChannels.some(c => c.id === chosen)) list.push(new Option('⚠️ قناة غير مربوطة، اختر غيرها', chosen));
    if (!chosen && youtubeChannels.length > 1) list.unshift(new Option('اختر القناة...', ''));
    select.replaceChildren(...list);
    select.value = chosen || (youtubeChannels.length === 1 ? youtubeChannels[0].id : '');
}

// قناة يوتيوب: لصاحب المنصة فقط، والنشر من السيرفر
async function refreshYoutubeStatus() {
    const label = document.getElementById('youtubeStatus');
    if (!label || !isOwnerUser()) return;
    let st = {};
    try {
        st = await (await fetch('/api/youtube/status', { headers: await authHeaders() })).json();
    } catch (e) {
        st = { error: 'تعذر فحص الربط الآن.' };
    }
    youtubeChannels = st.channels || [];
    const select = document.getElementById('ytChannel');
    const linked = youtubeChannels.length > 0;
    const remembered = [select.value, localStorage.getItem('ytChannel')].find(id => youtubeChannels.some(c => c.id === id));
    fillYtChannels(select, remembered);
    select.style.display = linked ? '' : 'none';
    const broken = youtubeChannels.filter(c => c.error);
    label.textContent = broken.length ? '❌ ' + broken.map(c => `${c.title}: ${c.error}`).join(' — ')
        : linked ? (youtubeChannels.length === 1 ? '✅ قناة واحدة مربوطة' : `✅ ${youtubeChannels.length} قنوات مربوطة، اختر منها`)
        : (st.error || st.message ? '❌ ' + (st.error || st.message) : 'غير متصل');
    document.getElementById('btnYoutubeConnect').textContent = linked ? '➕ ربط قناة أخرى' : '🔗 ربط القناة';
    document.getElementById('btnYoutubeDisconnect').style.display = linked ? '' : 'none';
}

document.addEventListener('click', async e => {
    const btn = e.target.closest('#btnYoutubeConnect, #btnYoutubeDisconnect');
    if (!btn) return;
    const connect = btn.id === 'btnYoutubeConnect';
    const channel = youtubeChannels.find(c => c.id === document.getElementById('ytChannel').value);
    if (!connect && !channel) return showAlert('اختر القناة التي تريد فصلها من القائمة أولاً.', 'error');
    if (!connect && !confirm(`الفيديوهات المجدولة لقناة «${channel.title}» لن تُنشر بعد فصلها. هل تريد الفصل؟`)) return;
    btn.disabled = true;
    try {
        const data = await (await fetch('/api/youtube/' + (connect ? 'connect' : 'disconnect?channelId=' + encodeURIComponent(channel.id)), { method: 'POST', headers: await authHeaders() })).json();
        if (!data.success) throw new Error(data.message);
        if (connect) location.href = data.url;
        else await refreshYoutubeStatus();
    } catch (err) {
        document.getElementById('youtubeStatus').textContent = '❌ ' + err.message;
    } finally {
        btn.disabled = false;
    }
});

document.addEventListener('change', e => {
    if (e.target.id === 'plat-youtube') document.getElementById('youtubeOptions').style.display = e.target.checked ? '' : 'none';
    if (e.target.id === 'ytChannel') localStorage.setItem('ytChannel', e.target.value);
});

window.addEventListener('load', () => {
    const fields = document.getElementById('youtubeOptions'), editFields = document.getElementById('editYoutubeOptions');
    fields.innerHTML = ytFieldsHtml(false);
    editFields.innerHTML = ytFieldsHtml(true);
    fillYtFields(fields);
    const result = new URLSearchParams(location.search).get('youtube');
    if (!result) return;
    history.replaceState(null, '', location.pathname);
    if (result === 'linked') showAlert('✅ تم ربط قناة يوتيوب. الفيديوهات المجدولة ستُنشر من السحابة حتى لو جهازك مقفول.', 'success');
    else showAlert('❌ ' + escapeHtml(result), 'error');
});

function youtubeResultText(r, post) {
    if (!r) return post.status === 'FAILED' ? '❌ لم يُنشر' : '☁️ مجدول';
    if (!r.success) return '❌ ' + (r.error || 'لم يُنشر');
    return '✅ تم النشر' + (r.channel ? ` على ${r.channel}` : '') + (r.privacy === 'private' ? ' (خاص)' : r.privacy === 'unlisted' ? ' (لمن معه الرابط)' : '');
}

let localAccountsTimer = null;
function watchLocalAccounts() {
    if (localAccountsTimer || !isOwnerUser()) return;
    refreshYoutubeStatus();
    const refresh = () => { if (!document.hidden && isOwnerUser()) localAccountsRequest().catch(() => {}); };
    refresh();
    localAccountsTimer = setInterval(refresh, 30000);
}

document.addEventListener('click', async e => {
    const btn = e.target.closest('[data-local-action]');
    if (!btn) return;
    const platform = btn.closest('[data-local-platform]').dataset.localPlatform;
    btn.disabled = true;
    try {
        await localAccountsRequest({
            platform,
            action: btn.dataset.localAction,
            companyUrl: document.getElementById('liCompanyUrl').value.trim(),
            pageName: document.getElementById('liPageName').value.trim()
        });
        showAlert(btn.dataset.localAction === 'connect'
            ? '🔑 خلال دقيقة ستفتح نافذة Chrome على جهازك. سجّل دخولك ثم اقفلها، وستُحفظ الجلسة.'
            : 'سيتوقف النشر على هذه المنصة خلال دقيقة.', 'success');
    } catch (err) {
        showAlert(escapeHtml(err.message), 'error');
    } finally {
        btn.disabled = false;
    }
});

function localPlatformStatus(post, plat) {
    const r = (post.localResults || {})[plat];
    if (r?.status === 'published') return '✅ تم النشر';
    if (r?.status === 'needs_review') return '⚠️ راجعه بنفسك';
    if (r?.status === 'failed' || r?.status === 'expired') return '❌ لم يُنشر';
    return post.status === 'PUBLISHED' ? '💻 في انتظار جهازك' : '⏳ مجدول';
}

if (window.supabase) {
    try {
        supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    } catch (e) {
        console.warn('تعذر تهيئة Supabase في الواجهة:', e);
    }
}

// دوال مساعدة عامة
function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
window.escapeHtml = escapeHtml;

// عناصر واجهة المستخدم
const pageSelector = document.getElementById('pageSelector');
const postContent = document.getElementById('postContent');
const charCounter = document.getElementById('charCounter');
const dropzone = document.getElementById('dropzone');
const mediaInput = document.getElementById('mediaInput');
const dropzonePrompt = document.getElementById('dropzonePrompt');
const mediaPreviewContainer = document.getElementById('mediaPreviewContainer');
const previewMediaWrapper = document.getElementById('previewMediaWrapper');
const btnRemoveMedia = document.getElementById('btnRemoveMedia');

const timingNow = document.getElementById('timingNow');
const timingSchedule = document.getElementById('timingSchedule');
const scheduleInputs = document.getElementById('scheduleInputs');
const scheduleDateTime = document.getElementById('scheduleDateTime');
const btnSubmit = document.getElementById('btnSubmit');
const btnSubmitText = document.getElementById('btnSubmitText');
const postForm = document.getElementById('postForm');
const statusAlert = document.getElementById('statusAlert');

// عناصر المعاينة الحية
const mockupText = document.getElementById('mockupText');
const mockupMedia = document.getElementById('mockupMedia');
const mockupProfileName = document.getElementById('mockupProfileName');
const mockupAvatar = document.getElementById('mockupAvatar');
const socialMockup = document.getElementById('socialMockup');
const tabButtons = document.querySelectorAll('.tab-btn');

// عناصر نافذة الإعدادات (SaaS Workspace)
const btnOpenSettings = document.getElementById('btnOpenSettings');
const btnQuickManagePages = document.getElementById('btnQuickManagePages');
const btnCloseSettings = document.getElementById('btnCloseSettings');
const btnCancelSettings = document.getElementById('btnCancelSettings');
const settingsModal = document.getElementById('settingsModal');

const inputMetaToken = document.getElementById('inputMetaToken');
const btnFetchPages = document.getElementById('btnFetchPages');
const btnFetchPagesText = document.getElementById('btnFetchPagesText');
const metaStatusMsg = document.getElementById('metaStatusMsg');
const discoveredPagesContainer = document.getElementById('discoveredPagesContainer');
const btnToggleAllPages = document.getElementById('btnToggleAllPages');
const pagesChecklist = document.getElementById('pagesChecklist');

const inputCloudName = document.getElementById('inputCloudName');
const inputCloudApiKey = document.getElementById('inputCloudApiKey');
const inputCloudApiSecret = document.getElementById('inputCloudApiSecret');
const btnTestCloudinary = document.getElementById('btnTestCloudinary');
const cloudStatusMsg = document.getElementById('cloudStatusMsg');
const btnSaveSettings = document.getElementById('btnSaveSettings');
const headerStatusText = document.getElementById('headerStatusText');

const webhookCallbackUrl = document.getElementById('webhookCallbackUrl');
const webhookVerifyToken = document.getElementById('webhookVerifyToken');
const btnCopyWebhookUrl = document.getElementById('btnCopyWebhookUrl');
const btnCopyWebhookToken = document.getElementById('btnCopyWebhookToken');

const onboardingBanner = document.getElementById('onboardingBanner');
const btnBannerConnect = document.getElementById('btnBannerConnect');

// عناصر التبويبات والمخطط (Meta Planner & Navigation Tabs)
const tabBtnComposer = document.getElementById('tabBtnComposer');
const tabBtnPlanner = document.getElementById('tabBtnPlanner');
const tabBtnAutoReply = document.getElementById('tabBtnAutoReply');
const tabBtnTelegramGroups = document.getElementById('tabBtnTelegramGroups');
const tabBtnBooster = document.getElementById('tabBtnBooster');
const tabBtnAdmin = document.getElementById('tabBtnAdmin');
const plannerBadgeCount = document.getElementById('plannerBadgeCount');
const boosterBadgeAccounts = document.getElementById('boosterBadgeAccounts');
const composerSection = document.getElementById('composerSection');
const plannerSection = document.getElementById('plannerSection');
const autoReplySection = document.getElementById('autoReplySection');
const telegramGroupsSection = document.getElementById('telegramGroupsSection');
const boosterSection = document.getElementById('boosterSection');
const adminSection = document.getElementById('adminSection');

// عناصر الرد التلقائي الذكي (AI Auto-Reply Bot)
const autoReplyMasterToggle = document.getElementById('toggleAutoReplyMaster') || document.getElementById('autoReplyMasterToggle');
const toggleMasterText = document.getElementById('autoReplyToggleLabel') || document.getElementById('toggleMasterText');
const arTargetPageSelector = document.getElementById('arTargetPageSelector');

// أدوات الفحص العميق (4 مراحل مع فاصل 60 ثانية)
const arWebsiteUrl = document.getElementById('inputWebsiteUrl') || document.getElementById('arWebsiteUrl');
const btnStartDeepCrawl = document.getElementById('btnStartDeepCrawl') || document.getElementById('btnScrapeWebsite');
const btnCrawlText = document.getElementById('btnCrawlText') || document.getElementById('btnScrapeText');
const deepCrawlProgressWrapper = document.getElementById('deepCrawlProgressWrapper');
const stepPillHome = document.getElementById('stepPillHome');
const stepPillServices = document.getElementById('stepPillServices');
const stepPillAbout = document.getElementById('stepPillAbout');
const stepPillContact = document.getElementById('stepPillContact');
const crawlerProgressBar = document.getElementById('crawlerProgressBar');
const crawlerStatusText = document.getElementById('crawlerStatusText');
const crawlerProgressPercent = document.getElementById('crawlerProgressPercent');
const crawlerCountdownCard = document.getElementById('crawlerCountdownCard');
const crawlerSecondsLeft = document.getElementById('crawlerSecondsLeft');
const scrapeStatus = document.getElementById('scrapeStatus');

// عناصر الإدخال اليدوي وقاعدة المعرفة
const arProjectName = document.getElementById('arProjectName');
const arNiche = document.getElementById('arNiche');
const servicesListContainer = document.getElementById('servicesListContainer');
const btnAddServiceRow = document.getElementById('btnAddServiceRow');
const arCallPhoneInput = document.getElementById('arCallPhoneInput');
const arWhatsappPhoneInput = document.getElementById('arWhatsappPhoneInput');
const waAutoConvertHint = document.getElementById('waAutoConvertHint');
const phonesListContainer = document.getElementById('phonesListContainer');
const btnAddPhoneRow = document.getElementById('btnAddPhoneRow');
const arEmailInput = document.getElementById('arEmailInput');
const socialLinksContainer = document.getElementById('socialLinksContainer');
const btnAddSocialRow = document.getElementById('btnAddSocialRow');

// نطاق المنشورات المستهدفة
const radioTargetAll = document.getElementById('radioTargetAll');
const radioTargetSpecific = document.getElementById('radioTargetSpecific');
const targetPostsWrapper = document.getElementById('targetPostsWrapper');
const btnRefreshPagePosts = document.getElementById('btnRefreshPagePosts');
const postsChecklistContainer = document.getElementById('postsChecklistContainer');

// توليد برومبت النظام بالذكاء الاصطناعي
const btnGenerateCustomPrompt = document.getElementById('btnGenerateCustomPrompt');
const btnGeneratePromptText = document.getElementById('btnGeneratePromptText');
const arCustomSystemPrompt = document.getElementById('arCustomSystemPrompt');
const arFixedCommentReply = document.getElementById('arFixedCommentReply');
const arFixedCommentAllComments = document.getElementById('arFixedCommentAllComments');
const arFixedDmMessage = document.getElementById('arFixedDmMessage');
const arFixedDmAllComments = document.getElementById('arFixedDmAllComments');

const btnSaveAutoReplyConfig = document.getElementById('btnSaveAutoReplyConfig');
const saveConfigStatus = document.getElementById('saveConfigStatus');

const arGroqApiKey = document.getElementById('arGroqApiKey');
const btnOpenGroqHelpModal = document.getElementById('btnOpenGroqHelpModal');
const groqHelpModal = document.getElementById('groqHelpModal');
const btnCloseGroqHelpModal = document.getElementById('btnCloseGroqHelpModal');
const btnCloseGroqHelpModalBtn = document.getElementById('btnCloseGroqHelpModalBtn');
const btnToggleGroqVisibility = document.getElementById('btnToggleGroqVisibility');
const btnVerifyGroqKey = document.getElementById('btnVerifyGroqKey');
const groqKeyStatusMsg = document.getElementById('groqKeyStatusMsg');
const checkLikeComment = document.getElementById('checkLikeComment');
const checkReplyComment = document.getElementById('checkReplyComment');
const checkSendDm = document.getElementById('checkSendDm');
const checkHideComment = document.getElementById('checkHideComment');

// عناصر تكرار المنشور المجدول
const checkRepeatPost = document.getElementById('checkRepeatPost');
const repeatOptions = document.getElementById('repeatOptions');
const repeatInterval = document.getElementById('repeatInterval');
const customDaysWrapper = document.getElementById('customDaysWrapper');
const repeatCustomDays = document.getElementById('repeatCustomDays');

if (checkRepeatPost) {
    checkRepeatPost.addEventListener('change', () => {
        if (repeatOptions) repeatOptions.style.display = checkRepeatPost.checked ? 'flex' : 'none';
    });
}
if (repeatInterval) {
    repeatInterval.addEventListener('change', () => {
        if (customDaysWrapper) customDaysWrapper.style.display = repeatInterval.value === 'custom_days' ? 'inline-flex' : 'none';
    });
}

const simSenderName = document.getElementById('simSenderName');
const simPostCaption = document.getElementById('simPostCaption');
const simComment = document.getElementById('simComment');
const btnRunSimulation = document.getElementById('btnRunSimulation');
const simResultsContainer = document.getElementById('simResultsContainer');
const simPublicReplyOutput = document.getElementById('simPublicReplyOutput');
const simPrivateMsgOutput = document.getElementById('simPrivateMsgOutput');

const btnRefreshLogs = document.getElementById('btnRefreshLogs');
const activityLogsList = document.getElementById('activityLogsList');

// عناصر شريط حجز الموعد من الجدول
const selectedSlotBanner = document.getElementById('selectedSlotBanner');
const selectedSlotText = document.getElementById('selectedSlotText');
const btnClearSlot = document.getElementById('btnClearSlot');

// عناصر مخطط ميتا التفاعلي
const btnOpenPlannerCta = document.getElementById('btnOpenPlannerCta');
const btnPlannerQuickAdd = document.getElementById('btnPlannerQuickAdd');
const btnPrevWeek = document.getElementById('btnPrevWeek');
const btnToday = document.getElementById('btnToday');
const btnNextWeek = document.getElementById('btnNextWeek');
const plannerDateDisplay = document.getElementById('plannerDateDisplay');
const plannerGrid = document.getElementById('plannerGrid');

// عناصر نافذة معاينة المنشور المجدول
const postPreviewModal = document.getElementById('postPreviewModal');
const btnClosePreviewModal = document.getElementById('btnClosePreviewModal');
const btnClosePreviewModalBtn = document.getElementById('btnClosePreviewModalBtn');
const btnDeleteFromPreviewModal = document.getElementById('btnDeleteFromPreviewModal');
const previewModalTitle = document.getElementById('previewModalTitle');
const previewModalSubtitle = document.getElementById('previewModalSubtitle');
const previewModalBody = document.getElementById('previewModalBody');

// متغيرات حالة مخطط ميتا
let plannerCurrentDate = new Date();
let plannerPlatformFilter = 'all';
let plannerStatusFilter = 'all';
let cachedScheduledPosts = [];
let activePreviewPostId = null;

// عناصر نافذة تعديل المنشور ومزامنة المنشورات ودليل المقاسات
const editPostModal = document.getElementById('editPostModal');
const btnCloseEditModal = document.getElementById('btnCloseEditModal');
const btnCancelEditModal = document.getElementById('btnCancelEditModal');
const btnSaveEditedPost = document.getElementById('btnSaveEditedPost');
const editPostId = document.getElementById('editPostId');
const editPostContent = document.getElementById('editPostContent');
const editScheduleTimeGroup = document.getElementById('editScheduleTimeGroup');
const editScheduledTime = document.getElementById('editScheduledTime');
const editPublishedNote = document.getElementById('editPublishedNote');
const btnEditFromPreviewModal = document.getElementById('btnEditFromPreviewModal');
const btnSyncPagePosts = document.getElementById('btnSyncPagePosts');
const btnToggleSizesGuide = document.getElementById('btnToggleSizesGuide');
const btnCloseSizesGuide = document.getElementById('btnCloseSizesGuide');
const imageSizesGuideCard = document.getElementById('imageSizesGuideCard');
// حالة إعدادات المستخدم والصفحات
let userConfig = {
    metaToken: '',
    selectedPageIds: [],
    pages: [],
    cloudinary: {
        cloudName: '',
        apiKey: '',
        apiSecret: ''
    }
};

let tempDiscoveredPages = [];
let currentAccounts = [];
let activePlatform = 'facebook';


// عناصر تخصيص الكابشن
const toggleCustomCaptions = document.getElementById('toggleCustomCaptions');
const generalCaptionBox = document.getElementById('generalCaptionBox');
const customCaptionsContainer = document.getElementById('customCaptionsContainer');
const captionTabButtons = document.querySelectorAll('.caption-tab-btn');
const customFb = document.getElementById('customFb');
const customIg = document.getElementById('customIg');
const customTw = document.getElementById('customTw');
const customLi = document.getElementById('customLi');
const counterTw = document.getElementById('counterTw');
const counterLi = document.getElementById('counterLi');
const counterFb = document.getElementById('counterFb');
const counterIg = document.getElementById('counterIg');

// عناصر استوديو تحريك وقص الصورة (Meta Style)
const imageStudioGroup = document.getElementById('imageStudioGroup');
const cropperSourceImage = document.getElementById('cropperSourceImage');
const btnApplyCrop = document.getElementById('btnApplyCrop');
const studioRatioBtns = document.querySelectorAll('.studio-ratio-btn');
const btnZoomIn = document.getElementById('btnZoomIn');
const btnZoomOut = document.getElementById('btnZoomOut');
const btnRotateLeft = document.getElementById('btnRotateLeft');
const btnRotateRight = document.getElementById('btnRotateRight');
const btnResetCrop = document.getElementById('btnResetCrop');

let cropperInstance = null;
let croppedImageBlob = null;
let currentAspectRatio = 1; // الافتراضي مربع 1:1

// عناصر نظام التعليقات التلقائية المتعددة وإرفاق الصور
const enableFirstComment = document.getElementById('enableFirstComment');
const firstCommentContainer = document.getElementById('firstCommentContainer');
const commentsRepeaterList = document.getElementById('commentsRepeaterList');
const btnAddCommentRow = document.getElementById('btnAddCommentRow');
const mockupFirstComment = document.getElementById('mockupFirstComment');
const mockupCommentText = document.getElementById('mockupCommentText');



// عناصر قائمة الجدولة
const scheduledList = document.getElementById('scheduledList');
const scheduledCount = document.getElementById('scheduledCount');

// الحالة المؤقتة للميديا المرفوعة
let selectedMediaFile = null;
let selectedMediaUrl = null;
let isVideo = false;

// 1. تحديث النص الحي والعداد
postContent.addEventListener('input', () => {
    const text = postContent.value.trim();
    const length = postContent.value.length;
    charCounter.textContent = `${length} حرف`;
    updateMockupText();
});

// تفعيل أو تعطيل تخصيص الكابشن لكل منصة
toggleCustomCaptions.addEventListener('change', () => {
    if (toggleCustomCaptions.checked) {
        generalCaptionBox.style.display = 'none';
        customCaptionsContainer.style.display = 'block';

        // نسخ النص العام للحقول المخصصة إذا كانت فارغة
        const currentVal = postContent.value.trim();
        if (!customFb.value && currentVal) customFb.value = currentVal;
        if (!customIg.value && currentVal) customIg.value = currentVal;
        if (customTw && !customTw.value && currentVal) customTw.value = currentVal;
        if (customLi && !customLi.value && currentVal) customLi.value = currentVal;

        updateCustomCounters();
    } else {
        generalCaptionBox.style.display = 'block';
        customCaptionsContainer.style.display = 'none';
    }
    updateMockupText();
});

// ==========================================================
// إدارة نظام التعليقات التلقائية المتعددة (Smart Auto-Comments Manager)
// ==========================================================
function createCommentCard(index, defaultText = '') {
    const card = document.createElement('div');
    card.className = 'comment-card-item';
    const isFirst = index === 0;

    card.innerHTML = `
        <div class="comment-card-header">
            <span class="comment-num-badge">
                💬 <span class="badge-title">${isFirst ? 'التعليق الأول (#1)' : `تعليق إضافي (#${index + 1})`}</span>
            </span>
            <div class="comment-card-actions">
                <span class="comment-char-counter">0 حرف</span>
                ${!isFirst ? `<button type="button" class="btn-del-comment" title="حذف هذا التعليق">🗑️ حذف</button>` : ''}
            </div>
        </div>
        <textarea class="comment-textarea" rows="2" placeholder="${isFirst ? 'اكتب التعليق الأول هنا... (الهاشتاجات تعمل 100% كنصوص تفاعلية)' : `اكتب التعليق الإضافي #${index + 1}...`}">${defaultText}</textarea>
        
        <input type="file" class="comment-file-input" accept="image/png, image/jpeg, image/webp" style="display: none;">
        
        <div class="comment-tools-bar">
            <div class="comment-quick-helpers">
                <button type="button" class="btn-comment-tool btn-insert-hash" title="إضافة هاشتاج سريع">#️⃣ هاشتاج</button>
                <button type="button" class="btn-comment-tool btn-insert-link" title="إضافة رابط">🔗 رابط</button>
            </div>
            <div>
                <button type="button" class="btn-upload-comment-img" title="إرفاق صورة تظهر داخل التعليق في فيسبوك">
                    <span>📸 إرفاق صورة (فيسبوك)</span>
                </button>
            </div>
        </div>

        <div class="comment-img-preview-box" style="display: none;">
            <img class="comment-img-thumb" src="" alt="Comment Attachment">
            <div class="comment-img-info">
                <span class="comment-img-name"></span>
                <span class="comment-img-badge">📘 مرفقة مع تعليق فيسبوك</span>
            </div>
            <button type="button" class="btn-remove-comment-img" title="إزالة الصورة">✕</button>
        </div>
    `;

    // العناصر الداخلية للكارت
    const textarea = card.querySelector('.comment-textarea');
    const counter = card.querySelector('.comment-char-counter');
    const fileInput = card.querySelector('.comment-file-input');
    const btnUpload = card.querySelector('.btn-upload-comment-img');
    const previewBox = card.querySelector('.comment-img-preview-box');
    const imgThumb = card.querySelector('.comment-img-thumb');
    const imgName = card.querySelector('.comment-img-name');
    const btnRemoveImg = card.querySelector('.btn-remove-comment-img');
    const btnDel = card.querySelector('.btn-del-comment');
    const btnHash = card.querySelector('.btn-insert-hash');
    const btnLink = card.querySelector('.btn-insert-link');

    // تحديث العداد الحي والمعاينة
    textarea.addEventListener('input', () => {
        counter.textContent = `${textarea.value.length} حرف`;
        updateCommentsMockup();
    });

    // إدراج نص عند موضع المؤشر
    function insertAtCursor(val) {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const text = textarea.value;
        textarea.value = text.substring(0, start) + val + text.substring(end);
        textarea.focus();
        textarea.selectionStart = textarea.selectionEnd = start + val.length;
        textarea.dispatchEvent(new Event('input'));
    }

    if (btnHash) {
        btnHash.addEventListener('click', () => {
            insertAtCursor('#');
        });
    }

    if (btnLink) {
        btnLink.addEventListener('click', () => {
            const url = prompt('أدخل الرابط المراد إضافته في التعليق:', 'https://');
            if (url) insertAtCursor(' ' + url + ' ');
        });
    }

    // إرفاق صورة بالتعليق
    if (btnUpload && fileInput) {
        btnUpload.addEventListener('click', () => {
            fileInput.click();
        });

        fileInput.addEventListener('change', () => {
            if (fileInput.files && fileInput.files[0]) {
                const file = fileInput.files[0];
                const reader = new FileReader();
                reader.onload = (e) => {
                    imgThumb.src = e.target.result;
                    imgName.textContent = file.name;
                    previewBox.style.display = 'inline-flex';
                    btnUpload.style.display = 'none';
                };
                reader.readAsDataURL(file);
            }
        });
    }

    if (btnRemoveImg && fileInput) {
        btnRemoveImg.addEventListener('click', () => {
            fileInput.value = '';
            previewBox.style.display = 'none';
            btnUpload.style.display = 'inline-flex';
        });
    }

    // زر حذف التعليق (للتعليقات بعد الأول)
    if (btnDel) {
        btnDel.addEventListener('click', () => {
            card.remove();
            reindexCommentCards();
            updateCommentsMockup();
        });
    }

    return card;
}

function reindexCommentCards() {
    if (!commentsRepeaterList) return;
    const cards = commentsRepeaterList.querySelectorAll('.comment-card-item');
    cards.forEach((card, idx) => {
        const badgeTitle = card.querySelector('.badge-title');
        const textarea = card.querySelector('.comment-textarea');
        const actions = card.querySelector('.comment-card-actions');
        let btnDel = card.querySelector('.btn-del-comment');

        if (idx === 0) {
            if (badgeTitle) badgeTitle.textContent = 'التعليق الأول (#1)';
            if (textarea && !textarea.value) textarea.placeholder = 'اكتب التعليق الأول هنا... (الهاشتاجات تعمل 100% كنصوص تفاعلية)';
            if (btnDel) btnDel.remove();
        } else {
            if (badgeTitle) badgeTitle.textContent = `تعليق إضافي (#${idx + 1})`;
            if (textarea && !textarea.value) textarea.placeholder = `اكتب التعليق الإضافي #${idx + 1}...`;
            if (!btnDel && actions) {
                const newDelBtn = document.createElement('button');
                newDelBtn.type = 'button';
                newDelBtn.className = 'btn-del-comment';
                newDelBtn.title = 'حذف هذا التعليق';
                newDelBtn.textContent = '🗑️ حذف';
                newDelBtn.addEventListener('click', () => {
                    card.remove();
                    reindexCommentCards();
                    updateCommentsMockup();
                });
                actions.appendChild(newDelBtn);
            }
        }
    });
}

function updateCommentsMockup() {
    if (!mockupFirstComment || !mockupCommentText) return;
    if (!enableFirstComment || !enableFirstComment.checked) {
        mockupFirstComment.style.display = 'none';
        return;
    }
    const firstTextarea = commentsRepeaterList?.querySelector('.comment-card-item:first-child .comment-textarea');
    const firstVal = firstTextarea ? firstTextarea.value.trim() : '';
    if (firstVal) {
        mockupCommentText.textContent = firstVal;
        mockupFirstComment.style.display = 'flex';
    } else {
        mockupFirstComment.style.display = 'none';
    }
}

function collectAllComments() {
    if (!enableFirstComment || !enableFirstComment.checked || !commentsRepeaterList) {
        return [];
    }
    const cards = commentsRepeaterList.querySelectorAll('.comment-card-item');
    const list = [];
    cards.forEach((card, idx) => {
        const textarea = card.querySelector('.comment-textarea');
        const fileInput = card.querySelector('.comment-file-input');
        const text = textarea ? textarea.value.trim() : '';
        const file = (fileInput && fileInput.files && fileInput.files[0]) ? fileInput.files[0] : null;

        if (text || file) {
            list.push({
                index: idx,
                text: text,
                file: file
            });
        }
    });
    return list;
}

// تهيئة نظام التعليقات التلقائية
if (enableFirstComment) {
    enableFirstComment.addEventListener('change', () => {
        if (firstCommentContainer) {
            firstCommentContainer.style.display = enableFirstComment.checked ? 'block' : 'none';
        }
        if (enableFirstComment.checked && commentsRepeaterList && commentsRepeaterList.children.length === 0) {
            commentsRepeaterList.appendChild(createCommentCard(0));
        }
        updateCommentsMockup();
    });
}

if (btnAddCommentRow && commentsRepeaterList) {
    btnAddCommentRow.addEventListener('click', () => {
        const currentCount = commentsRepeaterList.querySelectorAll('.comment-card-item').length;
        const newCard = createCommentCard(currentCount);
        commentsRepeaterList.appendChild(newCard);
        reindexCommentCards();
        const txt = newCard.querySelector('.comment-textarea');
        if (txt) txt.focus();
    });
}

// إنشاء الكارت الافتراضي للتعليق الأول
if (commentsRepeaterList && commentsRepeaterList.children.length === 0) {
    commentsRepeaterList.appendChild(createCommentCard(0));
}


// تبديل تابات الكابشن المخصص
captionTabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        captionTabButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        const target = btn.dataset.target;
        document.querySelectorAll('.caption-pane').forEach(p => p.style.display = 'none');
        document.getElementById(`pane-${target}`).style.display = 'block';

        // تفعيل نفس المنصة في المعاينة
        const platMap = {
            'cap-facebook': 'facebook',
            'cap-instagram': 'instagram',
            'cap-twitter': 'twitter',
            'cap-linkedin': 'linkedin'
        };
        const plat = platMap[target];
        if (plat) {
            const correspondingTab = document.querySelector(`.tab-btn[data-platform="${plat}"]`);
            if (correspondingTab) correspondingTab.click();
        }
    });
});

// تحديث عدادات الكابشن المخصص
function updateCustomCounters() {
    if (counterFb && customFb) counterFb.textContent = `${customFb.value.length} حرف`;
    if (counterIg && customIg) counterIg.textContent = `${customIg.value.length} حرف`;
    if (counterTw && customTw) counterTw.textContent = `${customTw.value.length} / 280`;
    if (counterLi && customLi) counterLi.textContent = `${customLi.value.length} حرف`;
}

[customFb, customIg, customTw, customLi].filter(Boolean).forEach(textarea => {
    textarea.addEventListener('input', () => {
        updateCustomCounters();
        updateMockupText();
    });
});

function updateMockupText() {
    if (toggleCustomCaptions.checked) {
        if (activePlatform === 'facebook') {
            mockupText.textContent = customFb.value.trim() || 'كابشن فيسبوك فارغ...';
        } else if (activePlatform === 'instagram') {
            mockupText.textContent = customIg.value.trim() || 'كابشن انستجرام فارغ...';
        } else if (activePlatform === 'twitter') {
            mockupText.textContent = customTw.value.trim() || 'تغريدة تويتر فارغة...';
        } else if (activePlatform === 'linkedin') {
            mockupText.textContent = customLi.value.trim() || 'منشور لينكيد إن فارغ...';
        }
    } else {
        mockupText.textContent = postContent.value.trim() || 'هنا ستظهر معاينة حية لنص المنشور كما سيراه المتابعون في خلاصتهم...';
    }
}

// 2. التحكم في السحب والإفلات للميديا (Drag & Drop)
dropzone.addEventListener('click', (e) => {
    if (e.target !== btnRemoveMedia) {
        mediaInput.click();
    }
});

dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
});

dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
});

dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleFileSelect(e.dataTransfer.files[0]);
    }
});

mediaInput.addEventListener('change', () => {
    if (mediaInput.files && mediaInput.files[0]) {
        handleFileSelect(mediaInput.files[0]);
    }
});

// غلاف الفيديو (اختياري)
const videoCoverGroup = document.getElementById('videoCoverGroup');
const coverInput = document.getElementById('coverInput');
const coverPreview = document.getElementById('coverPreview');

function resetVideoCover(show) {
    coverInput.value = '';
    coverPreview.style.display = 'none';
    coverPreview.removeAttribute('src');
    videoCoverGroup.style.display = show ? 'block' : 'none';
}

coverInput.addEventListener('change', () => {
    const file = coverInput.files[0];
    coverPreview.style.display = file ? 'block' : 'none';
    if (file) coverPreview.src = URL.createObjectURL(file);
});

function handleFileSelect(file) {
    selectedMediaFile = file;
    isVideo = file.type.startsWith('video/');
    resetVideoCover(isVideo);
    selectedMediaUrl = URL.createObjectURL(file);
    croppedImageBlob = null;

    // إظهار المعاينة في منطقة الرفع
    dropzonePrompt.style.display = 'none';
    mediaPreviewContainer.style.display = 'flex';
    previewMediaWrapper.innerHTML = '';

    if (isVideo) {
        if (cropperInstance) {
            cropperInstance.destroy();
            cropperInstance = null;
        }
        imageStudioGroup.style.display = 'none';
        const video = document.createElement('video');
        video.src = selectedMediaUrl;
        video.controls = true;
        previewMediaWrapper.appendChild(video);

        // المعاينة الحية في الكارت
        mockupMedia.innerHTML = `<video src="${selectedMediaUrl}" controls></video>`;
    } else {
        const img = document.createElement('img');
        img.src = selectedMediaUrl;
        previewMediaWrapper.appendChild(img);

        // تشغيل استوديو القص والتحريك التفاعلي مثل ميتا
        initCropper(selectedMediaUrl);
    }
}

// تشغيل استوديو التحريك والقص
function initCropper(imageUrl) {
    if (cropperInstance) {
        cropperInstance.destroy();
        cropperInstance = null;
    }

    imageStudioGroup.style.display = 'block';
    cropperSourceImage.src = imageUrl;

    cropperSourceImage.onload = () => {
        if (cropperInstance) {
            cropperInstance.destroy();
        }
        cropperInstance = new Cropper(cropperSourceImage, {
            aspectRatio: currentAspectRatio,
            viewMode: 1, // حصر الإطار داخل أبعاد الصورة
            dragMode: 'move', // تحريك وسحب الصورة بالماوس لمعرفة ما سيظهر وما سيختفي
            autoCropArea: 0.95,
            restore: false,
            guides: true, // شبكة الثلثين
            center: true,
            highlight: false,
            cropBoxMovable: true,
            cropBoxResizable: true,
            toggleDragModeOnDblclick: false,
            ready() {
                applyCropToMockup();
            },
            cropend() {
                applyCropToMockup();
            },
            zoom() {
                applyCropToMockup();
            }
        });
    };
}

// تطبيق القص وتحديث المعاينة الحية
function applyCropToMockup(showNotification = false) {
    if (!cropperInstance) return;

    const canvas = cropperInstance.getCroppedCanvas({
        maxWidth: 2048,
        maxHeight: 2048,
        imageSmoothingQuality: 'high'
    });

    if (!canvas) return;

    // تحديث المعاينة الحية فوراً
    const previewDataUrl = canvas.toDataURL('image/jpeg', 0.92);
    mockupMedia.innerHTML = `<img src="${previewDataUrl}" alt="Preview" style="width:100%; height:auto; object-fit:contain;">`;

    // تحويل الكانفاس إلى Blob لإرساله للسيرفر
    canvas.toBlob((blob) => {
        croppedImageBlob = blob;
    }, 'image/jpeg', 0.92);

    if (showNotification) {
        showAlert('✨ تم اعتماد وتطبيق أبعاد الصورة بنجاح! شاهد المعاينة الحية في الكارت الجانبي.', 'success');
    }
}

// التحكم في نسب الأبعاد (1:1، 4:5، 1.91:1، حر)
studioRatioBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        studioRatioBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        const ratio = btn.dataset.ratio;
        if (ratio === 'free') {
            currentAspectRatio = NaN;
            if (cropperInstance) cropperInstance.setAspectRatio(NaN);
        } else {
            currentAspectRatio = parseFloat(ratio);
            if (cropperInstance) cropperInstance.setAspectRatio(currentAspectRatio);
        }
        setTimeout(applyCropToMockup, 100);
    });
});

// أزرار التكبير والتدوير والاسترجاع
btnZoomIn.addEventListener('click', () => {
    if (cropperInstance) {
        cropperInstance.zoom(0.1);
        applyCropToMockup();
    }
});

btnZoomOut.addEventListener('click', () => {
    if (cropperInstance) {
        cropperInstance.zoom(-0.1);
        applyCropToMockup();
    }
});

btnRotateLeft.addEventListener('click', () => {
    if (cropperInstance) {
        cropperInstance.rotate(-90);
        applyCropToMockup();
    }
});

btnRotateRight.addEventListener('click', () => {
    if (cropperInstance) {
        cropperInstance.rotate(90);
        applyCropToMockup();
    }
});

btnResetCrop.addEventListener('click', () => {
    if (cropperInstance) {
        cropperInstance.reset();
        applyCropToMockup();
    }
});

btnApplyCrop.addEventListener('click', () => {
    applyCropToMockup(true);
});

// حذف الميديا المرفوعة
btnRemoveMedia.addEventListener('click', (e) => {
    e.stopPropagation();
    selectedMediaFile = null;
    selectedMediaUrl = null;
    croppedImageBlob = null;
    resetVideoCover(false);
    if (cropperInstance) {
        cropperInstance.destroy();
        cropperInstance = null;
    }
    imageStudioGroup.style.display = 'none';
    mediaInput.value = '';
    dropzonePrompt.style.display = 'block';
    mediaPreviewContainer.style.display = 'none';
    previewMediaWrapper.innerHTML = '';
    mockupMedia.innerHTML = `
        <div class="empty-media-placeholder">
            <span>لم يتم اختيار صورة أو فيديو بعد</span>
        </div>
    `;
});

// 3. تبديل خيار التوقيت (نشر فوري / جدولة)
timingNow.addEventListener('change', () => {
    scheduleInputs.style.display = 'none';
    btnSubmitText.textContent = 'نشر البوست الآن';
});

timingSchedule.addEventListener('change', () => {
    scheduleInputs.style.display = 'block';
    btnSubmitText.textContent = '⏰ حفظ وجدولة المنشور بالسحابة';

    // تعيين التاريخ الأدنى ليكون بعد 5 دقائق من الآن
    const now = new Date();
    now.setMinutes(now.getMinutes() + 5);
    const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    scheduleDateTime.min = localIso;
    if (!scheduleDateTime.value) {
        scheduleDateTime.value = localIso;
    }
});

// 4. تغيير تابات المعاينة للمنصات
tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        tabButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        activePlatform = btn.dataset.platform;

        socialMockup.className = 'social-mockup';
        socialMockup.classList.add(`${activePlatform}-mode`);

        updateMockupHeader();
        updateMockupText();
    });
});

// 5. إرسال النموذج (نشر أو جدولة)
postForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const isCustom = toggleCustomCaptions.checked;
    const content = postContent.value.trim();

    if (!isCustom && !content && !selectedMediaFile) {
        showAlert('يرجى كتابة نص أو اختيار صورة/فيديو على الأقل!', 'error');
        return;
    }

    // فحص وسائط Cloudinary: إذا تم رفع وسائط (صورة أو فيديو)، يلزم توفر بيانات Cloudinary الخاصة بالمستخدم
    const hasMedia = selectedMediaFile || croppedImageBlob;
    if (hasMedia) {
        const cConfig = userConfig.cloudinary;
        if (!cConfig || !cConfig.cloudName || !cConfig.apiKey || !cConfig.apiSecret) {
            showAlert('⚠️ لرفع الصور والفيديوهات، يرجى إدخال بيانات حساب Cloudinary السحابي المجاني الخاص بك أولاً في نافذة الإعدادات.', 'error');
            openSettingsModal();
            return;
        }
    }

    // تجميع المنصات المختارة
    const selectedPlatforms = [];
    ['facebook', 'instagram', 'twitter', 'linkedin', 'youtube'].forEach(plat => {
        const checkbox = document.getElementById(`plat-${plat}`);
        if (checkbox && checkbox.checked) {
            selectedPlatforms.push(plat);
        }
    });

    if (selectedPlatforms.length === 0) {
        showAlert('يرجى تحديد منصة واحدة على الأقل للنشر!', 'error');
        return;
    }

    if (selectedPlatforms.includes('youtube') && (croppedImageBlob || !selectedMediaFile?.type.startsWith('video/'))) {
        showAlert('⚠️ يوتيوب يقبل الفيديو فقط. أرفق فيديو أو ألغِ اختيار يوتيوب.', 'error');
        return;
    }
    if (selectedPlatforms.includes('youtube') && !document.getElementById('ytChannel').value) {
        showAlert(youtubeChannels.length ? '⚠️ اختر قناة يوتيوب من القائمة.' : '⚠️ اربط قناة يوتيوب أولاً.', 'error');
        return;
    }

    // تجميع أماكن النشر المحددة (بوست في الفيد / ستوري / كلاهما)
    const fbPlacements = [];
    if (document.getElementById('fb-opt-feed')?.checked) fbPlacements.push('feed');
    if (document.getElementById('fb-opt-story')?.checked) fbPlacements.push('story');
    if (selectedPlatforms.includes('facebook') && fbPlacements.length === 0) fbPlacements.push('feed');

    const igPlacements = [];
    if (document.getElementById('ig-opt-feed')?.checked) igPlacements.push('feed');
    if (document.getElementById('ig-opt-story')?.checked) igPlacements.push('story');
    if (selectedPlatforms.includes('instagram') && igPlacements.length === 0) igPlacements.push('feed');

    // فحص شرط الستوري: إذا كان النشر كـ Story فقط بدون Feed، يلزم إرفاق وسائط
    const onlyStoryFb = selectedPlatforms.includes('facebook') && fbPlacements.length === 1 && fbPlacements[0] === 'story';
    const onlyStoryIg = selectedPlatforms.includes('instagram') && igPlacements.length === 1 && igPlacements[0] === 'story';
    const hasAnyFeed = (selectedPlatforms.includes('facebook') && fbPlacements.includes('feed')) || 
                       (selectedPlatforms.includes('instagram') && igPlacements.includes('feed'));

    if ((onlyStoryFb || onlyStoryIg) && !hasAnyFeed && !selectedMediaFile && !croppedImageBlob) {
        showAlert('⚠️ نشر الستوري (Story) يشترط إرفاق صورة أو فيديو! يرجى رفع ملف وسائط أولاً.', 'error');
        return;
    }

    const isScheduled = timingSchedule.checked;
    const scheduleTime = scheduleDateTime.value;

    if (isScheduled && !scheduleTime) {
        showAlert('يرجى تحديد وقت وتاريخ الجدولة!', 'error');
        return;
    }

    const selectedPageId = pageSelector.value;
    if ((selectedPlatforms.includes('facebook') || selectedPlatforms.includes('instagram')) && !selectedPageId) {
        showAlert('⚠️ يرجى ربط صفحاتك أولاً عبر نافذة الإعدادات لاختيار الصفحة المستهدفة!', 'error');
        openSettingsModal();
        return;
    }

    // الكابشن المخصص لكل منصة
    const customCaptions = isCustom ? {
        facebook: customFb.value.trim(),
        instagram: customIg.value.trim(),
        ...(isOwnerUser() ? { twitter: customTw.value.trim(), linkedin: customLi.value.trim() } : {})
    } : null;

    const selectedRatio = document.querySelector('input[name="aspectRatio"]:checked')?.value || 'auto';

    // استخراج التعليقات التلقائية المتعددة إذا تم تفعيلها
    const collectedComments = collectAllComments();
    const isFcEnabled = enableFirstComment && enableFirstComment.checked && collectedComments.length > 0;

    // إذا كانت هناك صور مرفقة بالتعليقات، يلزم توفر بيانات Cloudinary
    const hasCommentImages = collectedComments.some(c => c.file);
    if (hasCommentImages) {
        const cConfig = userConfig.cloudinary;
        if (!cConfig || !cConfig.cloudName || !cConfig.apiKey || !cConfig.apiSecret) {
            showAlert('⚠️ لإرفاق صور داخل التعليقات، يرجى إدخال بيانات حساب Cloudinary السحابي المجاني الخاص بك أولاً في نافذة الإعدادات.', 'error');
            openSettingsModal();
            return;
        }
    }

    // استخراج بيانات الصفحة المحددة حالياً
    const targetAccount = currentAccounts.find(a => a.id === selectedPageId);

    // تجهيز البيانات
    const formData = new FormData();
    formData.append('content', content);
    formData.append('platforms', JSON.stringify(selectedPlatforms));
    formData.append('facebookPlacements', JSON.stringify(fbPlacements));
    formData.append('instagramPlacements', JSON.stringify(igPlacements));
    formData.append('pageId', selectedPageId);
    if (selectedPlatforms.includes('youtube')) {
        formData.append('youtube', JSON.stringify({ ...readYtFields(document.getElementById('youtubeOptions')), channelId: document.getElementById('ytChannel').value }));
    }
    if (targetAccount && targetAccount.access_token) {
        formData.append('pageAccessToken', targetAccount.access_token);
    }
    if (targetAccount && targetAccount.instagram && targetAccount.instagram.id) {
        formData.append('igUserId', targetAccount.instagram.id);
    }
    if (userConfig.metaToken) {
        formData.append('metaToken', userConfig.metaToken);
    }
    if (userConfig.cloudinary && userConfig.cloudinary.cloudName) {
        formData.append('userCloudinary', JSON.stringify(userConfig.cloudinary));
    }
    if (currentAuthUser) {
        formData.append('userId', currentAuthUser.id);
    }
    formData.append('isScheduled', isScheduled);
    formData.append('isCustomCaptions', isCustom);
    formData.append('customCaptions', JSON.stringify(customCaptions));
    formData.append('aspectRatio', selectedRatio);
    if (isFcEnabled) {
        const commentsJson = collectedComments.map(c => ({ text: c.text }));
        formData.append('comments', JSON.stringify(commentsJson));
        if (collectedComments[0]?.text) {
            formData.append('firstComment', collectedComments[0].text);
        }
        collectedComments.forEach(c => {
            if (c.file) {
                formData.append(`comment_image_${c.index}`, c.file, c.file.name);
            }
        });
    }
    if (isScheduled) {
        let isoScheduledTime = scheduleTime;
        try {
            const d = new Date(scheduleTime);
            if (!isNaN(d.getTime())) {
                isoScheduledTime = d.toISOString();
            }
        } catch {}
        formData.append('scheduledTime', isoScheduledTime);
        formData.append('timezoneOffset', new Date().getTimezoneOffset());

        if (checkRepeatPost && checkRepeatPost.checked) {
            formData.append('isRecurring', 'true');
            formData.append('repeatInterval', repeatInterval ? repeatInterval.value : 'daily');
            formData.append('repeatEvery', (repeatInterval && repeatInterval.value === 'custom_days' && repeatCustomDays) ? repeatCustomDays.value : '1');
            const checkGridDirectly = document.getElementById('checkRepeatOnGridDirectly');
            const gridCountInput = document.getElementById('repeatGridCountInput');
            if (checkGridDirectly && checkGridDirectly.checked) {
                formData.append('repeatGridCount', gridCountInput ? gridCountInput.value : '3');
            }
        } else {
            formData.append('isRecurring', 'false');
            formData.append('repeatInterval', 'none');
            formData.append('repeatEvery', '1');
        }
    }
    const mediaFile = croppedImageBlob
        ? new File([croppedImageBlob], selectedMediaFile ? selectedMediaFile.name : 'post-image.jpg', { type: croppedImageBlob.type })
        : selectedMediaFile;
    // الفيديو والملفات الكبيرة تُرفع مباشرة إلى Cloudinary، والسيرفر يستلم الرابط فقط
    const uploadDirect = mediaFile && (mediaFile.type.startsWith('video/') || mediaFile.size > 3 * 1024 * 1024);
    if (mediaFile && !uploadDirect) formData.append('media', mediaFile);

    btnSubmit.disabled = true;
    const originalText = btnSubmitText.textContent;
    const keepPageOpen = e => { e.preventDefault(); e.returnValue = ''; };

    try {
        if (uploadDirect) {
            window.addEventListener('beforeunload', keepPageOpen);
            btnSubmitText.textContent = 'جاري تجهيز الملف...';
            try {
                const fields = await window.mediaUpload.upload(mediaFile, {
                    headers: authHeaders,
                    cloudinary: userConfig.cloudinary,
                    forInstagram: selectedPlatforms.includes('instagram'),
                    onStatus: text => { btnSubmitText.textContent = text + ' — لا تغلق الصفحة'; }
                });
                Object.entries(fields).forEach(([k, v]) => formData.append(k, v));
                if (mediaFile.type.startsWith('video/') && coverInput.files[0]) {
                    const cover = await window.mediaUpload.upload(coverInput.files[0], {
                        headers: authHeaders,
                        cloudinary: userConfig.cloudinary,
                        forInstagram: false,
                        onStatus: text => { btnSubmitText.textContent = text.replace('الصورة', 'غلاف الفيديو'); }
                    });
                    formData.append('coverUrl', cover.mediaUrl);
                }
            } catch (e) {
                console.error(e);
                showAlert('⚠️ ' + escapeHtml(e.message.replace(/^⚠️\s*/, '')), 'error');
                return;
            }
        }
        btnSubmitText.textContent = isScheduled ? 'جاري الجدولة بالسحابة...' : 'جاري الإرسال للمنصات...';
        const response = await fetch('/api/publish', {
            method: 'POST',
            headers: await authHeaders(),
            body: formData
        });

        const result = await response.json();

        if (response.ok && result.success) {
            let msg = '';
            let alertType = 'success';

            if (isScheduled) {
                msg = `✅ تم جدولة المنشور بنجاح لينشر تلقائياً في: <strong>${new Date(scheduleTime).toLocaleString('ar-EG')}</strong>`;
            } else {
                const details = [];
                if (result.results) {
                    if (result.results.facebook) {
                        if (result.results.facebook.success) {
                            const fbParts = [];
                            if (result.results.facebook.feed?.success) fbParts.push('منشور في الصفحة 📝');
                            if (result.results.facebook.story?.success) fbParts.push('ستوري (Story) 📸');
                            details.push(`📘 <strong>فيسبوك:</strong> تم النشر بنجاح (${fbParts.join(' + ') || 'تمت العملية'})!`);
                        } else {
                            alertType = 'error';
                            details.push(`📘 <strong>فيسبوك:</strong> خطأ: ${result.results.facebook.error}`);
                        }
                    }
                    if (result.results.instagram) {
                        if (result.results.instagram.success) {
                            const igParts = [];
                            if (result.results.instagram.feed?.success) igParts.push('منشور في الحساب 📝');
                            if (result.results.instagram.story?.success) igParts.push('ستوري (Story) 📸');
                            details.push(`📸 <strong>انستجرام:</strong> تم النشر بنجاح (${igParts.join(' + ') || 'تمت العملية'})!`);
                        } else {
                            details.push(`📸 <strong>انستجرام:</strong> ${result.results.instagram.message || result.results.instagram.error}`);
                        }
                    }

                    const ytResult = result.results.youtube;
                    if (ytResult) {
                        if (!ytResult.success) alertType = 'error';
                        details.push(`▶️ <strong>يوتيوب:</strong> ${escapeHtml(youtubeResultText(ytResult, result.post))}${ytResult.success ? ` — <a href="${escapeHtml(ytResult.url)}" target="_blank" rel="noopener">فتح الفيديو</a>` : ''}`);
                    }

                    Object.keys(LOCAL_PLATFORM_LABELS).forEach(p => {
                        if (result.results[p]) details.push(`<strong>${LOCAL_PLATFORM_LABELS[p]}:</strong> في انتظار النشر من جهازك، وسيصلك إشعار على تيليجرام.`);
                    });

                    // تنبيهات التعليقات التلقائية
                    if (result.results.facebook?.comments && Array.isArray(result.results.facebook.comments)) {
                        const fbCount = result.results.facebook.comments.length;
                        const fbSuccess = result.results.facebook.comments.filter(c => c.success).length;
                        if (fbSuccess === fbCount) {
                            details.push(`💬 <strong>فيسبوك (التعليقات التلقائية):</strong> تم نشر ${fbCount} تعليق بنجاح بالتتابع مع الصور المرفقة!`);
                        } else {
                            details.push(`⚠️ <strong>فيسبوك (التعليقات التلقائية):</strong> تم نشر ${fbSuccess} من أصل ${fbCount} تعليق.`);
                        }
                    } else if (result.results.facebook?.firstComment) {
                        if (result.results.facebook.firstComment.success) {
                            details.push(`💬 <strong>فيسبوك (التعليق الأول):</strong> تم إضافة التعليق بنجاح!`);
                        } else {
                            details.push(`⚠️ <strong>فيسبوك (التعليق الأول):</strong> ${result.results.facebook.firstComment.error}`);
                        }
                    }

                    if (result.results.instagram?.comments && Array.isArray(result.results.instagram.comments)) {
                        const igCount = result.results.instagram.comments.length;
                        const igSuccess = result.results.instagram.comments.filter(c => c.success).length;
                        if (igSuccess === igCount) {
                            details.push(`💬 <strong>انستجرام (التعليقات التلقائية):</strong> تم نشر ${igCount} تعليق بنجاح بالتتابع!`);
                        } else {
                            details.push(`⚠️ <strong>انستجرام (التعليقات التلقائية):</strong> تم نشر ${igSuccess} من أصل ${igCount} تعليق.`);
                        }
                    } else if (result.results.instagram?.firstComment) {
                        if (result.results.instagram.firstComment.success) {
                            details.push(`💬 <strong>انستجرام (التعليق الأول):</strong> تم إضافة التعليق بنجاح!`);
                        } else {
                            details.push(`⚠️ <strong>انستجرام (التعليق الأول):</strong> ${result.results.instagram.firstComment.error}`);
                        }
                    }
                }
                msg = details.length > 0 ? details.join('<br>') : '🎉 تم النشر بنجاح على المنصات!';
            }

            showAlert(msg, alertType);

            // تصفير النموذج والتعليقات
            postContent.value = '';
            charCounter.textContent = '0 حرف';
            if (commentsRepeaterList) {
                commentsRepeaterList.innerHTML = '';
                commentsRepeaterList.appendChild(createCommentCard(0));
            }
            if (enableFirstComment) {
                enableFirstComment.checked = false;
                enableFirstComment.dispatchEvent(new Event('change'));
            }
            btnRemoveMedia.click();
            timingNow.checked = true;
            timingNow.dispatchEvent(new Event('change'));

            // تحديث قائمة المنشورات المجدولة
            loadScheduledPosts();
        } else {
            showAlert(result.message || 'حدث خطأ أثناء المعالجة', 'error');
        }
    } catch (err) {
        console.error(err);
        showAlert('تعذر الاتصال بالخادم، تأكد من تشغيل المشروع.', 'error');
    } finally {
        window.removeEventListener('beforeunload', keepPageOpen);
        btnSubmit.disabled = false;
        btnSubmitText.textContent = originalText;
    }
});

function showAlert(message, type) {
    statusAlert.innerHTML = message;
    statusAlert.className = `status-alert ${type}`;
    statusAlert.style.display = 'block';
    setTimeout(() => {
        statusAlert.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
}

// 6. تحميل وإدارة المنشورات المجدولة ومخطط ميتا (Meta Planner)
async function loadScheduledPosts() {
    if (!currentAuthUser) {
        cachedScheduledPosts = [];
        if (scheduledList) {
            scheduledList.innerHTML = `
                <div class="empty-scheduled">
                    <p>يرجى تسجيل الدخول لعرض منشوراتك وجدولتها.</p>
                </div>
            `;
        }
        if (scheduledCount) scheduledCount.textContent = '0 منشورات';
        if (plannerBadgeCount) plannerBadgeCount.textContent = '0';
        renderPlannerView();
        return;
    }

    try {
        const userIdParam = currentAuthUser ? `&userId=${encodeURIComponent(currentAuthUser.id)}` : '';
        const response = await fetch(`/api/scheduled?all=true${userIdParam}`);
        const posts = await response.json();
        cachedScheduledPosts = Array.isArray(posts) ? posts : [];

        // تصفية المنشورات قيد الانتظار للعدادات
        const pendingPosts = cachedScheduledPosts.filter(p => p.status === 'PENDING');
        const countText = `${pendingPosts.length} منشورات`;
        if (scheduledCount) scheduledCount.textContent = countText;
        if (plannerBadgeCount) plannerBadgeCount.textContent = pendingPosts.length;

        // 1. تحديث القائمة الجانبية السريعة
        if (scheduledList) {
            if (pendingPosts.length === 0) {
                scheduledList.innerHTML = `
                    <div class="empty-scheduled">
                        <p>لا توجد منشورات مجدولة حالياً. اكتب منشوراً أو اضغط على جدول المخطط لجدولته في أي ساعة!</p>
                    </div>
                `;
            } else {
                scheduledList.innerHTML = '';
                pendingPosts.forEach(post => {
                    const item = document.createElement('div');
                    item.className = 'scheduled-item';
                    
                    const dateStr = new Date(post.scheduledTime).toLocaleString('ar-EG', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                    });

                    const platformsBadges = (post.platforms || []).map(p => {
                        let placementText = '';
                        if (p === 'facebook') {
                            const hasFeed = (post.facebookPlacements || []).includes('feed');
                            const hasStory = (post.facebookPlacements || []).includes('story');
                            placementText = (hasFeed && hasStory) ? ' (بوست + ستوري)' : (hasStory ? ' (ستوري 📸)' : '');
                            return `<span class="platform-mini-badge facebook">📘 فيسبوك${placementText}</span>`;
                        }
                        if (p === 'instagram') {
                            const hasFeed = (post.instagramPlacements || []).includes('feed');
                            const hasStory = (post.instagramPlacements || []).includes('story');
                            placementText = (hasFeed && hasStory) ? ' (بوست + ستوري)' : (hasStory ? ' (ستوري 📸)' : '');
                            return `<span class="platform-mini-badge instagram">📸 انستجرام${placementText}</span>`;
                        }
                        return `<span class="platform-mini-badge">${LOCAL_PLATFORM_LABELS[p] || escapeHtml(p)}</span>`;
                    }).join(' ');

                    let recurringBadge = '';
                    if (post.isRecurring && post.repeatInterval && post.repeatInterval !== 'none') {
                        const intvMap = {
                            daily: 'تكرار يومي',
                            weekly: 'تكرار أسبوعي',
                            monthly: 'تكرار شهري',
                            custom_days: `تكرار كل ${post.repeatEvery || 1} أيام`
                        };
                        recurringBadge = ` <span class="platform-mini-badge recurring" style="background: rgba(16, 185, 129, 0.15); color: #10b981; border: 1px solid rgba(16, 185, 129, 0.4);">🔄 ${intvMap[post.repeatInterval] || post.repeatInterval}</span>`;
                    }

                    item.innerHTML = `
                        <div class="scheduled-info">
                            <div class="scheduled-date">⏰ ${dateStr}</div>
                            <div class="scheduled-snippet">${post.content || (post.mediaUrl ? '📁 وسائط بدون نص' : '')}</div>
                            <div class="scheduled-platforms">${platformsBadges}${recurringBadge}</div>
                        </div>
                        <div class="scheduled-item-actions">
                            <button type="button" class="btn-quick-repeat-list" onclick="event.stopPropagation(); window.openRepeatPostModalById('${post.id}')" title="🔁 تكرار على الجدول" style="background: rgba(46,160,67,0.15); border: 1px solid rgba(46,160,67,0.4); color: #3fb950; font-size: 13px; cursor: pointer; padding: 4px 8px; border-radius: 6px;">🔁</button>
                            <button type="button" class="btn-quick-preview-list" onclick="event.stopPropagation(); window.openPostPreviewModalById('${post.id}')" title="معاينة تفاصيل المنشور">👁️</button>
                            <button type="button" class="btn-quick-edit-list" onclick="event.stopPropagation(); window.openEditPostModalById('${post.id}')" title="تعديل المنشور">✏️</button>
                            <button type="button" class="btn-delete-scheduled" onclick="event.stopPropagation(); window.handleDeletePostById('${post.id}')" title="إلغاء المنشور">🗑️</button>
                        </div>
                    `;

                    scheduledList.appendChild(item);
                });
            }
        }

        // 2. تحديث جدول مخطط ميتا الأسبوعي
        renderMetaPlanner();

    } catch (err) {
        console.error('فشل في جلب المنشورات المجدولة', err);
    }
}

// ========================================================
// نظام التبويبات والمخطط الأسبوعي التفاعلي (Meta Planner)
// ========================================================

// 1. دالة التبديل بين التبويبات
// شات بوت ماسنجر (تحت التعديل): عرض الحالة وتجربة الردود داخل اللوحة فقط
const CHATBOT_MODES = {
    draft: ['تحت التعديل - غير جاهز', 'البوت مقفول ولا يرد على أي عميل. الرد على التعليقات شغال زي ما هو.'],
    test: ['وضع الاختبار', 'البوت يرد على حسابات الاختبار المحددة فقط.'],
    live: ['تحت التجربة', 'البوت مفعّل، وفي انتظار موافقة ميتا على مراجعة التطبيق ليرد على كل العملاء. هذه الأداة ظاهرة لك وحدك.']
};
const CHATBOT_CHECKS = { token: 'توكن الصفحة', tables: 'جداول قاعدة البيانات' };

async function loadChatbotUI() {
    if (!isOwnerUser()) return;
    try {
        const d = await (await fetch('/api/chatbot/status')).json();
        const [label, note] = CHATBOT_MODES[d.mode];
        const pill = document.getElementById('chatbotPill');
        pill.dataset.mode = d.mode;
        pill.textContent = label;
        document.getElementById('chatbotNote').textContent = note;
        document.getElementById('chatbotChecks').replaceChildren(...Object.entries(CHATBOT_CHECKS).map(([k, name]) => {
            const li = document.createElement('li');
            li.className = d.checks[k] ? 'done' : '';
            li.textContent = `${name}: ${d.checks[k] ? 'جاهز' : 'ناقص'}`;
            return li;
        }));
    } catch (e) {
        document.getElementById('chatbotNote').textContent = 'تعذر قراءة حالة البوت.';
    }
}

async function tryChatbot(text, payload = '') {
    const log = document.getElementById('chatbotLog');
    const bubble = (cls, t) => {
        const p = document.createElement('p');
        p.className = cls;
        p.textContent = t;
        log.append(p);
        return p;
    };
    const first = !log.children.length;
    bubble('me', text);
    try {
        const r = await (await fetch('/api/chatbot/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: payload ? '' : text, payload, first }) })).json();
        bubble('bot', r.text);
        const row = document.createElement('div');
        row.className = 'chatbot-options';
        r.buttons.forEach((b) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = b.title;
            btn.addEventListener('click', () => tryChatbot(b.title, b.payload));
            row.append(btn);
        });
        if (r.handoff) row.textContent = 'هنا البوت يسكت وموظف يكمل المحادثة.';
        log.append(row);
    } catch (e) {
        bubble('bot', 'تعذر تشغيل التجربة.');
    }
    log.scrollTop = log.scrollHeight;
}

document.getElementById('chatbotForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('chatbotInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    tryChatbot(text);
});

function switchTab(tabName) {
    if (tabBtnComposer) tabBtnComposer.classList.remove('active');
    if (tabBtnPlanner) tabBtnPlanner.classList.remove('active');
    if (tabBtnAutoReply) tabBtnAutoReply.classList.remove('active');
    if (tabBtnTelegramGroups) tabBtnTelegramGroups.classList.remove('active');
    if (tabBtnBooster) tabBtnBooster.classList.remove('active');
    if (tabBtnAdmin) tabBtnAdmin.classList.remove('active');

    if (composerSection) composerSection.style.display = 'none';
    if (plannerSection) plannerSection.style.display = 'none';
    if (autoReplySection) autoReplySection.style.display = 'none';
    if (telegramGroupsSection) telegramGroupsSection.style.display = 'none';
    if (boosterSection) boosterSection.style.display = 'none';
    if (adminSection) adminSection.style.display = 'none';

    if (tabName === 'planner') {
        if (tabBtnPlanner) tabBtnPlanner.classList.add('active');
        if (plannerSection) {
            plannerSection.style.display = 'block';
            plannerSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        renderMetaPlanner();
    } else if (tabName === 'autoreply') {
        if (tabBtnAutoReply) tabBtnAutoReply.classList.add('active');
        if (autoReplySection) {
            autoReplySection.style.display = 'block';
            autoReplySection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        loadChatbotUI();
        loadAutoReplyConfigUI();
        loadAutoReplyLogsUI();
    } else if (tabName === 'telegram-groups') {
        if (tabBtnTelegramGroups) tabBtnTelegramGroups.classList.add('active');
        if (telegramGroupsSection) {
            telegramGroupsSection.style.display = 'block';
            telegramGroupsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        loadTelegramConfigUI();
        loadTargetGroupsUI();
        loadGroupSharePagesUI();
    } else if (tabName === 'booster') {
        if (tabBtnBooster) tabBtnBooster.classList.add('active');
        if (boosterSection) {
            boosterSection.style.display = 'flex';
            boosterSection.style.flexDirection = 'column';
            boosterSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        loadBoosterUI();
        if (typeof initClientAgentSync === 'function') initClientAgentSync();
    } else if (tabName === 'admin') {
        if (tabBtnAdmin) tabBtnAdmin.classList.add('active');
        if (adminSection) {
            adminSection.style.display = 'block';
            adminSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        loadAdminUsersUI();
    } else {
        if (tabBtnComposer) tabBtnComposer.classList.add('active');
        if (composerSection) {
            composerSection.style.display = 'grid';
            composerSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }
}

// ربط أزرار التبويبات
if (tabBtnComposer) tabBtnComposer.addEventListener('click', () => switchTab('composer'));
if (tabBtnPlanner) tabBtnPlanner.addEventListener('click', () => switchTab('planner'));
if (tabBtnAutoReply) tabBtnAutoReply.addEventListener('click', () => switchTab('autoreply'));
if (tabBtnTelegramGroups) tabBtnTelegramGroups.addEventListener('click', () => switchTab('telegram-groups'));
if (tabBtnBooster) tabBtnBooster.addEventListener('click', () => switchTab('booster'));
if (tabBtnAdmin) tabBtnAdmin.addEventListener('click', () => switchTab('admin'));
if (btnOpenPlannerCta) btnOpenPlannerCta.addEventListener('click', () => switchTab('planner'));

// زر إضافة سريعة من رأس المخطط
if (btnPlannerQuickAdd) {
    btnPlannerQuickAdd.addEventListener('click', () => {
        // تحديد موعد الساعة القادمة
        const nextHour = new Date();
        nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
        scheduleDateTime.value = formatLocalDateTime(nextHour);
        timingSchedule.checked = true;
        timingSchedule.dispatchEvent(new Event('change'));
        if (selectedSlotBanner && selectedSlotText) {
            selectedSlotText.textContent = formatArabicSlot(nextHour);
            selectedSlotBanner.style.display = 'flex';
        }
        switchTab('composer');
        postContent.focus();
    });
}

// زر إلغاء حجز الموعد المحدد
if (btnClearSlot) {
    btnClearSlot.addEventListener('click', () => {
        if (selectedSlotBanner) selectedSlotBanner.style.display = 'none';
        timingNow.checked = true;
        timingNow.dispatchEvent(new Event('change'));
    });
}

// 2. دوال معالجة وتنسيق التواريخ
function formatLocalDateTime(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
}

const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const ARABIC_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function formatArabicSlot(d) {
    const dayName = ARABIC_DAYS[d.getDay()];
    const dayNum = d.getDate();
    const monthName = ARABIC_MONTHS[d.getMonth()];
    let hours = d.getHours();
    const ampm = hours >= 12 ? 'مساءً' : 'صباحاً';
    hours = hours % 12 || 12;
    const formattedHours = String(hours).padStart(2, '0');
    return `${dayName} ${dayNum} ${monthName} — الساعة ${formattedHours}:00 ${ampm}`;
}

function formatHour12(h) {
    const ampm = h >= 12 ? 'م' : 'ص';
    const hour12 = h % 12 || 12;
    return `${String(hour12).padStart(2, '0')}:00 ${ampm}`;
}

function isSameDay(d1, d2) {
    return d1.getFullYear() === d2.getFullYear() &&
           d1.getMonth() === d2.getMonth() &&
           d1.getDate() === d2.getDate();
}

// استخراج أيام الأسبوع السبعة بدءاً من السبت
function getWeekDays(baseDate) {
    const d = new Date(baseDate);
    d.setHours(0, 0, 0, 0);
    // السبت = 6، الأحد = 0، الإثنين = 1 ...
    const dayOfWeek = d.getDay();
    const diffToSaturday = (dayOfWeek + 1) % 7;
    const saturday = new Date(d);
    saturday.setDate(d.getDate() - diffToSaturday);

    const week = [];
    for (let i = 0; i < 7; i++) {
        const current = new Date(saturday);
        current.setDate(saturday.getDate() + i);
        week.push(current);
    }
    return week;
}

// 3. دالة حجز موعد والنقل لاستوديو الكتابة فور الضغط على أي خانة بالجدول
function scheduleAtSlot(dateStr, hour) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const target = new Date(y, m - 1, d, hour, 0, 0, 0);

    // 1. ضبط حقل التاريخ والوقت
    scheduleDateTime.value = formatLocalDateTime(target);

    // 2. تفعيل خيار الجدولة
    timingSchedule.checked = true;
    timingSchedule.dispatchEvent(new Event('change'));

    // 3. إظهار بنر تأكيد حجز الموعد
    if (selectedSlotBanner && selectedSlotText) {
        selectedSlotText.textContent = formatArabicSlot(target);
        selectedSlotBanner.style.display = 'flex';
    }

    // 4. الانتقال لتبويب الإنشاء
    switchTab('composer');

    // 5. التركيز والتنبيه البصري
    setTimeout(() => {
        postContent.focus();
        if (scheduleInputs) {
            scheduleInputs.scrollIntoView({ behavior: 'smooth', block: 'center' });
            scheduleInputs.style.boxShadow = '0 0 25px rgba(88, 166, 255, 0.8)';
            setTimeout(() => {
                scheduleInputs.style.boxShadow = '';
            }, 1200);
        }
    }, 150);
}

// 4. التنقل في أسابيع المخطط
if (btnPrevWeek) {
    btnPrevWeek.addEventListener('click', () => {
        plannerCurrentDate.setDate(plannerCurrentDate.getDate() - 7);
        renderMetaPlanner();
    });
}

if (btnNextWeek) {
    btnNextWeek.addEventListener('click', () => {
        plannerCurrentDate.setDate(plannerCurrentDate.getDate() + 7);
        renderMetaPlanner();
    });
}

if (btnToday) {
    btnToday.addEventListener('click', () => {
        plannerCurrentDate = new Date();
        renderMetaPlanner();
    });
}

// أزرار فلترة المنصات في المخطط
document.querySelectorAll('.filter-btn[data-filter]').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('.filter-btn[data-filter]').forEach(b => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        plannerPlatformFilter = e.currentTarget.dataset.filter;
        renderMetaPlanner();
    });
});

// أزرار فلترة الحالة في المخطط (الكل، مجدول، منشورة)
document.querySelectorAll('.status-filter-btn[data-status]').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('.status-filter-btn[data-status]').forEach(b => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        plannerStatusFilter = e.currentTarget.dataset.status;
        renderMetaPlanner();
    });
});

// 5. رسم وتوليد جدول مخطط ميتا (Render Meta Planner Grid)
function renderMetaPlanner() {
    if (!plannerGrid) return;

    const today = new Date();
    const weekDays = getWeekDays(plannerCurrentDate);

    // تحديث نص نطاق الأسبوع في الرأس
    if (plannerDateDisplay) {
        const startDay = weekDays[0];
        const endDay = weekDays[6];
        plannerDateDisplay.textContent = `${startDay.getDate()} ${ARABIC_MONTHS[startDay.getMonth()]} — ${endDay.getDate()} ${ARABIC_MONTHS[endDay.getMonth()]} ${endDay.getFullYear()}`;
    }

    plannerGrid.innerHTML = '';

    // أ) توليد صف الرأس (رأس عمود الوقت + رؤوس أيام الأسبوع السبعة)
    const timeHeader = document.createElement('div');
    timeHeader.className = 'grid-header-cell time-header';
    timeHeader.textContent = '⏰ الوقت';
    plannerGrid.appendChild(timeHeader);

    weekDays.forEach(day => {
        const isCurrentDay = isSameDay(day, today);
        const dayHeader = document.createElement('div');
        dayHeader.className = `grid-header-cell ${isCurrentDay ? 'is-today' : ''}`;
        
        const dayName = ARABIC_DAYS[day.getDay()];
        const dayNum = day.getDate();
        const monthName = ARABIC_MONTHS[day.getMonth()];

        dayHeader.innerHTML = `
            <div class="day-name">${dayName}</div>
            <div class="day-date">${dayNum} ${monthName}</div>
            ${isCurrentDay ? '<span class="today-badge">اليوم</span>' : ''}
        `;
        plannerGrid.appendChild(dayHeader);
    });

    // ب) توليد صفوف الساعات (24 ساعة كاملة من 00:00 إلى 23:00)
    for (let hour = 0; hour < 24; hour++) {
        // خلية الساعة (العمود الأيمن)
        const timeCell = document.createElement('div');
        timeCell.className = 'grid-time-cell';
        timeCell.textContent = formatHour12(hour);
        plannerGrid.appendChild(timeCell);

        // خلايا الأيام السبعة لهذه الساعة
        weekDays.forEach(day => {
            const isCurrentDay = isSameDay(day, today);
            const slotCell = document.createElement('div');
            const yearStr = day.getFullYear();
            const monthStr = String(day.getMonth() + 1).padStart(2, '0');
            const dayStr = String(day.getDate()).padStart(2, '0');
            const dateKey = `${yearStr}-${monthStr}-${dayStr}`;

            slotCell.className = `grid-slot-cell ${isCurrentDay ? 'is-today-col' : ''}`;
            slotCell.dataset.date = dateKey;
            slotCell.dataset.hour = hour;

            // البحث عن منشورات تطابق هذا اليوم والساعة (سواء مجدولة أو تم نشرها)
            const matchingPosts = cachedScheduledPosts.filter(post => {
                const targetTime = post.scheduledTime || post.publishedAt || post.createdAt;
                if (!targetTime) return false;
                const postDate = new Date(targetTime);
                const isMatchingTime = isSameDay(postDate, day) && postDate.getHours() === hour;
                if (!isMatchingTime) return false;

                if (plannerPlatformFilter !== 'all' && !(post.platforms || []).includes(plannerPlatformFilter)) {
                    return false;
                }
                if (plannerStatusFilter !== 'all' && post.status !== plannerStatusFilter) {
                    return false;
                }
                return true;
            });

            if (matchingPosts.length > 0) {
                // الخانة تحتوي على منشورات
                slotCell.classList.add('has-posts');

                matchingPosts.forEach(post => {
                    const targetTime = post.scheduledTime || post.publishedAt || post.createdAt;
                    const postDate = new Date(targetTime);
                    const minutesStr = String(postDate.getMinutes()).padStart(2, '0');
                    const timeTag = `${formatHour12(hour).replace(':00', `:${minutesStr}`)}`;

                    const isFb = (post.platforms || []).includes('facebook');
                    const isIg = (post.platforms || []).includes('instagram');
                    const platformsHtml = `${isFb ? '📘' : ''} ${isIg ? '📸' : ''} ${(post.platforms || []).includes('twitter') ? '𝕏' : ''} ${(post.platforms || []).includes('linkedin') ? '💼' : ''} ${(post.platforms || []).includes('youtube') ? '▶️' : ''}`;
                    const isPublished = post.status === 'PUBLISHED';

                    const chip = document.createElement('div');
                    chip.className = `planner-post-chip ${isPublished ? 'status-published' : ''}`;
                    chip.title = isPublished ? 'منشور تم نشره — اضغط للمعاينة والتعديل' : 'منشور مجدول بالسحابة — اضغط للمعاينة';

                    let thumbHtml = '';
                    if (post.mediaUrl) {
                        const isVideo = post.mediaType && post.mediaType.startsWith('video');
                        if (isVideo) {
                            thumbHtml = '<div class="chip-thumbnail" style="display:flex;align-items:center;justify-content:center;background:#000;font-size:16px;">🎬</div>';
                        } else {
                            thumbHtml = `<img src="${post.mediaUrl}" class="chip-thumbnail" alt="Thumb">`;
                        }
                    }

                    const snippet = post.content ? post.content.slice(0, 45) + (post.content.length > 45 ? '...' : '') : 'وسائط بدون نص';
                    const statusTag = isPublished ? '<span style="font-size:10px;color:#3fb950;font-weight:bold;">✅ منشور</span>' : '<span style="font-size:10px;color:var(--accent);">⏳ مجدول</span>';

                    chip.innerHTML = `
                        <div class="chip-top">
                            <span class="chip-platforms">${platformsHtml} ${statusTag}</span>
                            <span class="chip-time-badge">${timeTag}</span>
                        </div>
                        <div class="chip-content">
                            ${thumbHtml}
                            <p class="chip-text">${snippet}</p>
                        </div>
                        <div class="chip-actions">
                            <button type="button" class="btn-chip-action repeat btn-chip-repeat" onclick="event.stopPropagation(); window.openRepeatPostModalById('${post.id}')" title="🔁 تكرار على الجدول">🔁</button>
                            <button type="button" class="btn-chip-action btn-chip-view" onclick="event.stopPropagation(); window.openPostPreviewModalById('${post.id}')" title="معاينة كاملة">👁️</button>
                            <button type="button" class="btn-chip-action btn-chip-edit" onclick="event.stopPropagation(); window.openEditPostModalById('${post.id}')" title="تعديل المنشور">✏️</button>
                            <button type="button" class="btn-chip-action delete btn-chip-del" onclick="event.stopPropagation(); window.handleDeletePostById('${post.id}')" title="حذف المنشور">🗑️</button>
                        </div>
                    `;

                    // عند الضغط على الكارت بالكامل تفتح المعاينة
                    chip.addEventListener('click', (e) => {
                        if (e.target.closest('.btn-chip-action')) return;
                        openPostPreviewModal(post);
                    });

                    slotCell.appendChild(chip);
                });

            } else {
                // الخانة فارغة ومتاحة للجدولة
                slotCell.classList.add('empty-slot');
                slotCell.title = `اضغط لجدولة منشور في: ${ARABIC_DAYS[day.getDay()]} الساعة ${hour}:00`;
                slotCell.innerHTML = `
                    <div class="slot-hover-action">
                        <span class="slot-hover-icon">+</span>
                        <span>جدولة ${hour}:00</span>
                    </div>
                `;

                // عند الضغط على أي خانة فارغة: فتح استوديو الكتابة وجدولة المنشور في ذلك الوقت فوراً!
                slotCell.addEventListener('click', () => {
                    scheduleAtSlot(dateKey, hour);
                });
            }

            plannerGrid.appendChild(slotCell);
        });
    }
}

// دوال الوصول السريع العامة للنقر المباشر من الواجهة
window.openPostPreviewModalById = function(id) {
    console.log('[Meta Planner] Opening preview for post id:', id);
    const post = (cachedScheduledPosts || []).find(p => String(p.id) === String(id));
    if (post) {
        openPostPreviewModal(post);
    } else {
        console.warn('[Meta Planner] Post not found in cache for id:', id);
    }
};

window.openEditPostModalById = function(id) {
    console.log('[Meta Planner] Opening edit for post id:', id);
    const post = (cachedScheduledPosts || []).find(p => String(p.id) === String(id));
    if (post) {
        openEditPostModal(post);
    } else {
        console.warn('[Meta Planner] Post not found in cache for id:', id);
    }
};

window.handleDeletePostById = function(id) {
    const post = (cachedScheduledPosts || []).find(p => String(p.id) === String(id));
    if (post) {
        handleDeletePost(post);
    }
};

// 6. نافذة تفاصيل ومعاينة المنشور (Post Preview Modal)
function openPostPreviewModal(post) {
    try {
        if (!post) {
            console.warn('[openPostPreviewModal] No post provided');
            return;
        }
        const modalEl = document.getElementById('postPreviewModal');
        const bodyEl = document.getElementById('previewModalBody');
        if (!modalEl || !bodyEl) {
            console.error('[openPostPreviewModal] Modal DOM elements missing');
            return;
        }
        activePreviewPostId = post.id;

        const targetTime = post.scheduledTime || post.publishedAt || post.createdAt || new Date();
        const postDate = new Date(targetTime);
        const dateFormatted = !isNaN(postDate.getTime()) ? formatArabicSlot(postDate) : 'توقيت غير محدد';
        const isPublished = post.status === 'PUBLISHED';

        const titleEl = document.getElementById('previewModalTitle');
        const subtitleEl = document.getElementById('previewModalSubtitle');
        if (titleEl) {
            titleEl.textContent = isPublished ? 'معاينة منشور تم نشره' : 'معاينة منشور مجدول بالسحابة';
        }
        if (subtitleEl) {
            subtitleEl.textContent = `توقيت النشر: ${dateFormatted} (${isPublished ? '✅ تم النشر' : '⏳ قيد الانتظار'})`;
        }

        const isFb = (post.platforms || []).includes('facebook');
        const isIg = (post.platforms || []).includes('instagram');

        const fbPlacements = Array.isArray(post.facebookPlacements) && post.facebookPlacements.length > 0
            ? post.facebookPlacements
            : (isFb ? ['feed'] : []);
        const igPlacements = Array.isArray(post.instagramPlacements) && post.instagramPlacements.length > 0
            ? post.instagramPlacements
            : (isIg ? ['feed'] : []);

        const hasFbFeed = fbPlacements.includes('feed');
        const hasFbStory = fbPlacements.includes('story');
        const hasIgFeed = igPlacements.includes('feed');
        const hasIgStory = igPlacements.includes('story');

        let platformsCardsHtml = '';
        const localPlats = (post.platforms || []).filter(p => LOCAL_PLATFORM_LABELS[p]);
        const isYt = (post.platforms || []).includes('youtube');
        if (!isFb && !isIg && !isYt && localPlats.length === 0) {
            platformsCardsHtml = `
                <div class="preview-platform-card">
                    <span class="preview-pill-tag none">⚠️ لم يتم تحديد منصة</span>
                </div>
            `;
        } else {
            if (isFb) {
                platformsCardsHtml += `
                    <div class="preview-platform-card facebook">
                        <span class="platform-badge-title">📘 Facebook:</span>
                        <div class="preview-tags-list">
                            ${hasFbFeed ? '<span class="preview-pill-tag feed">📝 بوست (Feed)</span>' : ''}
                            ${hasFbStory ? '<span class="preview-pill-tag story">📸 ستوري (Story)</span>' : ''}
                            ${(!hasFbFeed && !hasFbStory) ? '<span class="preview-pill-tag none">تلقائي</span>' : ''}
                        </div>
                    </div>
                `;
            }
            if (isIg) {
                platformsCardsHtml += `
                    <div class="preview-platform-card instagram">
                        <span class="platform-badge-title">📸 Instagram:</span>
                        <div class="preview-tags-list">
                            ${hasIgFeed ? '<span class="preview-pill-tag feed">📝 بوست (Feed)</span>' : ''}
                            ${hasIgStory ? '<span class="preview-pill-tag story">📸 ستوري (Story)</span>' : ''}
                            ${(!hasIgFeed && !hasIgStory) ? '<span class="preview-pill-tag none">تلقائي</span>' : ''}
                        </div>
                    </div>
                `;
            }
        }

        if (isYt) {
            const yt = post.publishResults?.youtube;
            platformsCardsHtml += `
                <div class="preview-platform-card">
                    <span class="platform-badge-title">▶️ يوتيوب:</span>
                    <div class="preview-tags-list">
                        <span class="preview-pill-tag feed">${escapeHtml(youtubeResultText(yt, post))}</span>
                        ${/^https:\/\//.test(yt?.url || '') ? `<a href="${escapeHtml(yt.url)}" target="_blank" rel="noopener">فتح الفيديو</a>` : ''}
                    </div>
                </div>
            `;
        }

        localPlats.forEach(p => {
            const url = (post.localResults || {})[p]?.url;
            platformsCardsHtml += `
                <div class="preview-platform-card">
                    <span class="platform-badge-title">${LOCAL_PLATFORM_LABELS[p]}:</span>
                    <div class="preview-tags-list">
                        <span class="preview-pill-tag feed">${localPlatformStatus(post, p)}</span>
                        ${/^https:\/\//.test(url || '') ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">فتح المنشور</a>` : ''}
                    </div>
                </div>
            `;
        });

        let mediaHtml = '';
        if (post.mediaUrl) {
            const isVideo = post.mediaType && post.mediaType.startsWith('video');
            if (isVideo) {
                mediaHtml = `
                    <div class="preview-media-frame">
                        <video src="${post.mediaUrl}" controls style="max-width:100%;border-radius:8px;"></video>
                    </div>
                `;
            } else {
                mediaHtml = `
                    <div class="preview-media-frame">
                        <img src="${post.mediaUrl}" alt="Media Preview" style="max-width:100%;border-radius:8px;">
                    </div>
                `;
            }
        }

        let firstCommentHtml = '';
        if (Array.isArray(post.comments) && post.comments.length > 0) {
            const validComments = post.comments.filter(Boolean);
            if (validComments.length > 0) {
                firstCommentHtml = `
                    <div class="preview-first-comment-box" style="margin-top:14px;background:rgba(88,166,255,0.06);border:1px solid rgba(88,166,255,0.2);border-radius:8px;padding:12px;">
                        <strong style="color:var(--accent);display:block;margin-bottom:8px;">💬 التعليقات التلقائية المتتابعة (${validComments.length}):</strong>
                        <div style="display:flex;flex-direction:column;gap:8px;">
                            ${validComments.map((c, i) => {
                                const commentText = typeof c === 'string' ? c : (c?.text || '');
                                const commentImg = (typeof c === 'object' && c) ? c.imageUrl : null;
                                return `
                                <div style="background:rgba(0,0,0,0.3);padding:8px 12px;border-radius:6px;border:1px solid rgba(255,255,255,0.08);font-size:13px;">
                                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                                        <span style="color:#58a6ff;font-weight:700;font-size:12px;">تعليق #${i + 1}</span>
                                        ${commentImg ? '<span style="font-size:11px;color:#3fb950;">📸 صورة مرفقة</span>' : ''}
                                    </div>
                                    ${commentText ? `<p style="margin:0;color:var(--text-primary);line-height:1.4;">${commentText}</p>` : ''}
                                    ${commentImg ? `<div style="margin-top:6px;"><img src="${commentImg}" style="max-height:90px;border-radius:6px;border:1px solid rgba(255,255,255,0.2);box-shadow:0 2px 8px rgba(0,0,0,0.4);"></div>` : ''}
                                </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                `;
            }
        } else if (post.firstComment) {
            firstCommentHtml = `
                <div class="preview-first-comment-box" style="margin-top:14px;background:rgba(88,166,255,0.06);border:1px solid rgba(88,166,255,0.2);border-radius:8px;padding:12px;">
                    <strong style="color:var(--accent);display:block;margin-bottom:4px;">💬 التعليق الأول التلقائي:</strong>
                    <p style="margin:0;color:var(--text-primary);font-size:13px;line-height:1.4;">${post.firstComment}</p>
                </div>
            `;
        }

        bodyEl.innerHTML = `
            <div class="preview-post-card">
                <div class="preview-meta-row" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                    <div style="font-size:12px;color:var(--text-secondary);">
                        موعد التنفيذ: <strong style="color:#58a6ff;">${dateFormatted}</strong>
                    </div>
                    <div>
                        <span style="font-size:12px;background:rgba(88,166,255,0.15);color:var(--accent);padding:3px 10px;border-radius:12px;font-weight:600;">
                            ${isPublished ? '✅ تم النشر' : '⏳ مجدول بالسحابة'}
                        </span>
                    </div>
                </div>

                <!-- بلوك المنصات والستوري المستهدفة -->
                <div class="preview-platforms-box">
                    <div class="preview-platforms-label">
                        <span>🎯 المنصات المستهدفة وطريقة النشر (بوست / ستوري):</span>
                    </div>
                    <div class="preview-platforms-row">
                        ${platformsCardsHtml}
                    </div>
                </div>

                <div style="font-size:14px;color:var(--text-primary);white-space:pre-wrap;line-height:1.6;margin:12px 0;">
                    ${post.content ? post.content : '<em style="color:var(--text-secondary);">منشور وسائط بدون نص</em>'}
                </div>

                ${mediaHtml}
                ${firstCommentHtml}
            </div>
        `;

        const editActionBtn = document.getElementById('btnEditFromPreviewModal');
        if (editActionBtn) {
            editActionBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                closePostPreviewModal();
                openEditPostModal(post);
            };
        }

        const repeatActionBtn = document.getElementById('btnRepeatFromPreviewModal');
        if (repeatActionBtn) {
            repeatActionBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                closePostPreviewModal();
                window.openRepeatPostModalById(post.id);
            };
        }

        const deleteActionBtn = document.getElementById('btnDeleteFromPreviewModal');
        if (deleteActionBtn) {
            deleteActionBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                handleDeletePost(post);
            };
        }

        modalEl.style.setProperty('display', 'flex', 'important');
        modalEl.style.setProperty('z-index', '100000', 'important');
    } catch (err) {
        console.error('Error opening preview modal:', err);
    }
}

function closePostPreviewModal() {
    const modalEl = document.getElementById('postPreviewModal');
    if (modalEl) modalEl.style.setProperty('display', 'none', 'important');
    activePreviewPostId = null;
}

if (btnClosePreviewModal) btnClosePreviewModal.addEventListener('click', closePostPreviewModal);
if (btnClosePreviewModalBtn) btnClosePreviewModalBtn.addEventListener('click', closePostPreviewModal);

// إغلاق النافذة عند الضغط على الخلفية
if (postPreviewModal) {
    postPreviewModal.addEventListener('click', (e) => {
        if (e.target === postPreviewModal) closePostPreviewModal();
    });
}

// دالة حذف المنشور (مجدول أو منشور مع خيار الحذف من ميتا)
async function handleDeletePost(post) {
    if (!post) return;
    const isPub = post.status === 'PUBLISHED';
    let deleteFromMeta = false;

    if (isPub) {
        const confirmMsg = 'هذا المنشور تم نشره بالفعل على المنصات!\n\nهل تريد حذفه من فيسبوك وانستجرام أيضاً؟\n- اضغط (OK / موافق) لحذفه نهائياً من فيسبوك وإنستجرام ومن المخطط.\n- اضغط (Cancel / إلغاء) لحذفه من جدول المواعيد فقط.';
        deleteFromMeta = confirm(confirmMsg);
    } else {
        if (!confirm('هل أنت متأكد من إلغاء هذا المنشور المجدول؟')) return;
    }

    try {
        const url = `/api/scheduled/${post.id}${deleteFromMeta ? '?deleteFromMeta=true' : ''}`;
        const res = await fetch(url, { method: 'DELETE' });
        const data = await res.json();
        showAlert(data.message || 'تم حذف المنشور بنجاح.', 'success');
        closePostPreviewModal();
        loadScheduledPosts();
    } catch (e) {
        showAlert('حدث خطأ أثناء محاولة حذف المنشور.', 'error');
    }
}

// دالة فتح نافذة تعديل المنشور
function openEditPostModal(post) {
    try {
        if (!post) {
            console.warn('[openEditPostModal] No post provided');
            return;
        }
        const modalEl = document.getElementById('editPostModal');
        if (!modalEl) {
            console.error('[openEditPostModal] editPostModal not found');
            return;
        }

        closePostPreviewModal();

        const idInput = document.getElementById('editPostId');
        const contentInput = document.getElementById('editPostContent');
        const timeGroup = document.getElementById('editScheduleTimeGroup');
        const timeInput = document.getElementById('editScheduledTime');
        const pubNote = document.getElementById('editPublishedNote');

        if (idInput) idInput.value = post.id;
        if (contentInput) contentInput.value = post.content || '';

        const isPub = post.status === 'PUBLISHED';
        if (timeGroup) {
            timeGroup.style.display = isPub ? 'none' : 'block';
        }
        if (pubNote) {
            pubNote.style.display = isPub ? 'block' : 'none';
        }
        if (timeInput && !isPub && post.scheduledTime) {
            try {
                const d = new Date(post.scheduledTime);
                if (!isNaN(d.getTime())) {
                    timeInput.value = formatLocalDateTime(d);
                }
            } catch {}
        }

        // ضبط واختيار المنصات والستوري في نافذة التعديل
        const editPlatGroup = document.getElementById('editPlatformsGroup');
        const editPlatFb = document.getElementById('editPlatFacebook');
        const editPlatIg = document.getElementById('editPlatInstagram');
        const editFbFeed = document.getElementById('editFbOptFeed');
        const editFbStory = document.getElementById('editFbOptStory');
        const editIgFeed = document.getElementById('editIgOptFeed');
        const editIgStory = document.getElementById('editIgOptStory');
        const editCardFb = document.getElementById('editCardFacebook');
        const editCardIg = document.getElementById('editCardInstagram');

        if (editPlatGroup) {
            editPlatGroup.style.display = isPub ? 'none' : 'block';
        }

        const postPlats = Array.isArray(post.platforms) ? post.platforms : [];
        const isFb = postPlats.includes('facebook');
        const isIg = postPlats.includes('instagram');

        const fbPlacements = Array.isArray(post.facebookPlacements) && post.facebookPlacements.length > 0
            ? post.facebookPlacements
            : (isFb ? ['feed'] : []);
        const igPlacements = Array.isArray(post.instagramPlacements) && post.instagramPlacements.length > 0
            ? post.instagramPlacements
            : (isIg ? ['feed'] : []);

        if (editPlatFb) editPlatFb.checked = isFb;
        if (editFbFeed) editFbFeed.checked = fbPlacements.includes('feed');
        if (editFbStory) editFbStory.checked = fbPlacements.includes('story');

        if (editPlatIg) editPlatIg.checked = isIg;
        if (editIgFeed) editIgFeed.checked = igPlacements.includes('feed');
        if (editIgStory) editIgStory.checked = igPlacements.includes('story');

        function updateEditPlatVisuals() {
            if (editCardFb && editPlatFb) {
                editCardFb.classList.toggle('active', editPlatFb.checked);
                editCardFb.classList.toggle('inactive', !editPlatFb.checked);
            }
            if (editCardIg && editPlatIg) {
                editCardIg.classList.toggle('active', editPlatIg.checked);
                editCardIg.classList.toggle('inactive', !editPlatIg.checked);
            }
            if (editFbFeed) editFbFeed.closest('.edit-placement-pill')?.classList.toggle('active', editFbFeed.checked);
            if (editFbStory) editFbStory.closest('.edit-placement-pill')?.classList.toggle('active-story', editFbStory.checked);
            if (editIgFeed) editIgFeed.closest('.edit-placement-pill')?.classList.toggle('active', editIgFeed.checked);
            if (editIgStory) editIgStory.closest('.edit-placement-pill')?.classList.toggle('active-story', editIgStory.checked);
        }

        [['editPlatTwitter', 'editCardTwitter', 'twitter'], ['editPlatLinkedin', 'editCardLinkedin', 'linkedin'], ['editPlatYoutube', 'editCardYoutube', 'youtube']].forEach(([inputId, cardId, plat]) => {
            const input = document.getElementById(inputId);
            const card = document.getElementById(cardId);
            if (!input || !card) return;
            const paint = () => {
                card.classList.toggle('active', input.checked);
                card.classList.toggle('inactive', !input.checked);
            };
            input.checked = postPlats.includes(plat);
            input.onchange = paint;
            paint();
        });

        const ytEdit = document.getElementById('editYoutubeOptions');
        if (ytEdit && isOwnerUser()) {
            fillYtFields(ytEdit, post.youtube || {});
            fillYtChannels(ytEdit.querySelector('[data-yt="channelId"]'), post.youtube?.channelId);
        }

        updateEditPlatVisuals();

        if (editPlatFb) {
            editPlatFb.onchange = () => {
                if (editPlatFb.checked) {
                    if (!editFbFeed.checked && !editFbStory.checked) editFbFeed.checked = true;
                } else {
                    editFbFeed.checked = false;
                    editFbStory.checked = false;
                }
                updateEditPlatVisuals();
            };
        }
        if (editFbFeed) {
            editFbFeed.onchange = () => {
                if (editFbFeed.checked) editPlatFb.checked = true;
                else if (!editFbStory.checked) editPlatFb.checked = false;
                updateEditPlatVisuals();
            };
        }
        if (editFbStory) {
            editFbStory.onchange = () => {
                if (editFbStory.checked) editPlatFb.checked = true;
                else if (!editFbFeed.checked) editPlatFb.checked = false;
                updateEditPlatVisuals();
            };
        }

        if (editPlatIg) {
            editPlatIg.onchange = () => {
                if (editPlatIg.checked) {
                    if (!editIgFeed.checked && !editIgStory.checked) editIgFeed.checked = true;
                } else {
                    editIgFeed.checked = false;
                    editIgStory.checked = false;
                }
                updateEditPlatVisuals();
            };
        }
        if (editIgFeed) {
            editIgFeed.onchange = () => {
                if (editIgFeed.checked) editPlatIg.checked = true;
                else if (!editIgStory.checked) editPlatIg.checked = false;
                updateEditPlatVisuals();
            };
        }
        if (editIgStory) {
            editIgStory.onchange = () => {
                if (editIgStory.checked) editPlatIg.checked = true;
                else if (!editIgFeed.checked) editPlatIg.checked = false;
                updateEditPlatVisuals();
            };
        }

        modalEl.style.setProperty('display', 'flex', 'important');
        modalEl.style.setProperty('z-index', '100000', 'important');
    } catch (err) {
        console.error('Error opening edit modal:', err);
    }
}

function closeEditPostModal() {
    const modalEl = document.getElementById('editPostModal');
    if (modalEl) modalEl.style.setProperty('display', 'none', 'important');
}

if (btnCloseEditModal) btnCloseEditModal.addEventListener('click', closeEditPostModal);
if (btnCancelEditModal) btnCancelEditModal.addEventListener('click', closeEditPostModal);
if (editPostModal) {
    editPostModal.addEventListener('click', (e) => {
        if (e.target === editPostModal) closeEditPostModal();
    });
}

// حفظ تعديل المنشور
if (btnSaveEditedPost) {
    btnSaveEditedPost.addEventListener('click', async () => {
        const id = editPostId ? editPostId.value : null;
        if (!id) return;
        const newContent = editPostContent ? editPostContent.value.trim() : '';
        const newTime = editScheduledTime ? editScheduledTime.value : null;

        const currentPost = (cachedScheduledPosts || []).find(p => String(p.id) === String(id));
        const isPub = currentPost?.status === 'PUBLISHED';

        let newPlatforms = undefined;
        let newFbPlacements = undefined;
        let newIgPlacements = undefined;

        if (!isPub) {
            newPlatforms = [];
            const editPlatFb = document.getElementById('editPlatFacebook');
            const editPlatIg = document.getElementById('editPlatInstagram');
            const editFbFeed = document.getElementById('editFbOptFeed');
            const editFbStory = document.getElementById('editFbOptStory');
            const editIgFeed = document.getElementById('editIgOptFeed');
            const editIgStory = document.getElementById('editIgOptStory');

            if (editPlatFb && editPlatFb.checked) newPlatforms.push('facebook');
            if (editPlatIg && editPlatIg.checked) newPlatforms.push('instagram');
            if (document.getElementById('editPlatTwitter')?.checked) newPlatforms.push('twitter');
            if (document.getElementById('editPlatLinkedin')?.checked) newPlatforms.push('linkedin');
            if (document.getElementById('editPlatYoutube')?.checked) newPlatforms.push('youtube');

            newFbPlacements = [];
            if (editFbFeed && editFbFeed.checked) newFbPlacements.push('feed');
            if (editFbStory && editFbStory.checked) newFbPlacements.push('story');
            if (newPlatforms.includes('facebook') && newFbPlacements.length === 0) newFbPlacements.push('feed');

            newIgPlacements = [];
            if (editIgFeed && editIgFeed.checked) newIgPlacements.push('feed');
            if (editIgStory && editIgStory.checked) newIgPlacements.push('story');
            if (newPlatforms.includes('instagram') && newIgPlacements.length === 0) newIgPlacements.push('feed');

            if (newPlatforms.length === 0) {
                showAlert('يرجى تحديد منصة واحدة على الأقل للنشر!', 'error');
                return;
            }

            // فحص شرط الستوري في التعديل: إذا كان ستوري فقط بدون بوست وبدون وسائط
            const onlyFbStory = newPlatforms.includes('facebook') && newFbPlacements.length === 1 && newFbPlacements[0] === 'story';
            const onlyIgStory = newPlatforms.includes('instagram') && newIgPlacements.length === 1 && newIgPlacements[0] === 'story';
            const hasFeed = (newPlatforms.includes('facebook') && newFbPlacements.includes('feed')) ||
                            (newPlatforms.includes('instagram') && newIgPlacements.includes('feed'));

            if ((onlyFbStory || onlyIgStory) && !hasFeed && !currentPost?.mediaUrl) {
                showAlert('⚠️ نشر الستوري (Story) يشترط توفر صورة أو فيديو! هذا المنشور لا يحتوي على وسائط، يرجى تفعيل نشر البوست (Feed) أيضاً.', 'error');
                return;
            }
        }

        btnSaveEditedPost.disabled = true;
        const originalText = btnSaveEditedPost.textContent;
        btnSaveEditedPost.textContent = 'جاري الحفظ...';

        try {
            const payload = {
                content: newContent,
                scheduledTime: newTime ? new Date(newTime).toISOString() : undefined
            };
            if (!isPub) {
                payload.platforms = newPlatforms;
                payload.facebookPlacements = newFbPlacements;
                payload.instagramPlacements = newIgPlacements;
                if (newPlatforms.includes('youtube')) payload.youtube = readYtFields(document.getElementById('editYoutubeOptions'));
            }

            const res = await fetch(`/api/scheduled/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (data.success) {
                showAlert(data.message || 'تم حفظ التعديلات بنجاح!', 'success');
                if (currentPost && data.post) {
                    Object.assign(currentPost, data.post);
                }
                closeEditPostModal();
                loadScheduledPosts();
            } else {
                showAlert(data.message || 'تعذر تعديل المنشور.', 'error');
            }
        } catch (e) {
            showAlert('فشل الاتصال بالخادم لحفظ التعديلات.', 'error');
        } finally {
            btnSaveEditedPost.disabled = false;
            btnSaveEditedPost.textContent = originalText;
        }
    });
}

// زر مزامنة منشورات الصفحة من فيسبوك
if (btnSyncPagePosts) {
    btnSyncPagePosts.addEventListener('click', async () => {
        const selectedPageId = pageSelector ? pageSelector.value : '';
        if (!selectedPageId) {
            showAlert('يرجى اختيار الصفحة أولاً من القائمة العلوية لمزامنة منشوراتها.', 'error');
            return;
        }

        btnSyncPagePosts.classList.add('loading');
        btnSyncPagePosts.disabled = true;
        const origContent = btnSyncPagePosts.innerHTML;
        btnSyncPagePosts.innerHTML = '<span class="sync-icon">🔄</span><span>جاري مزامنة المنشورات من فيسبوك...</span>';

        try {
            const res = await fetch('/api/posts/sync-page', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pageId: selectedPageId })
            });
            const data = await res.json();
            if (data.success) {
                showAlert(`✨ تمت المزامنة بنجاح! تم استيراد ${data.addedCount} منشور وإضافتها لجدول المواعيد.`, 'success');
                loadScheduledPosts();
            } else {
                showAlert(data.message || 'تعذر مزامنة منشورات الصفحة.', 'error');
            }
        } catch (e) {
            showAlert('حدث خطأ أثناء الاتصال بميتا لمزامنة المنشورات.', 'error');
        } finally {
            btnSyncPagePosts.classList.remove('loading');
            btnSyncPagePosts.disabled = false;
            btnSyncPagePosts.innerHTML = origContent;
        }
    });
}

// دليل المقاسات التفاعلي
if (btnToggleSizesGuide && imageSizesGuideCard) {
    btnToggleSizesGuide.addEventListener('click', () => {
        const isHidden = imageSizesGuideCard.style.display === 'none' || !imageSizesGuideCard.style.display;
        imageSizesGuideCard.style.display = isHidden ? 'block' : 'none';
        if (isHidden) imageSizesGuideCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
}
if (btnCloseSizesGuide && imageSizesGuideCard) {
    btnCloseSizesGuide.addEventListener('click', () => {
        imageSizesGuideCard.style.display = 'none';
    });
}


// ========================================================
// 7. إدارة الإعدادات وحسابات المستخدم (SaaS BYOK Workspace)
// ========================================================

async function loadUserSettings() {
    if (!currentAuthUser) {
        userConfig = { pages: [], selectedPageIds: [], metaToken: '', cloudinary: {} };
        return;
    }

    const userKey = 'socialflow_user_' + currentAuthUser.id;
    // مسح المفتاح المشترك القديم تماماً لمنع أي تداخل بين الحسابات
    localStorage.removeItem('socialflow_user_config');

    userConfig = { pages: [], selectedPageIds: [], metaToken: '', cloudinary: {} };
    try {
        const saved = localStorage.getItem(userKey);
        if (saved) {
            userConfig = JSON.parse(saved);
        }
    } catch (e) {
        userConfig = { pages: [], selectedPageIds: [], metaToken: '', cloudinary: {} };
    }

    // مزامنة البيانات الحية من سحابة Supabase الخاصة بهذا المستخدم تحديداً
    if (supabaseClient) {
        try {
            const { data, error } = await supabaseClient
                .from('user_profiles')
                .select('*')
                .eq('id', currentAuthUser.id)
                .maybeSingle();

            if (data) {
                userConfig.metaToken = data.meta_access_token || '';
                userConfig.pages = Array.isArray(data.selected_pages) ? data.selected_pages : [];
                userConfig.selectedPageIds = userConfig.pages.map(p => p.id);
                userConfig.groqApiKey = data.groq_api_key || '';
                userConfig.autoReplyConfig = data.auto_reply_config || null;
                // جلب بيانات Cloudinary الخاصة بهذا المستخدم من auto_reply_config
                userConfig.cloudinary = data.auto_reply_config?.cloudinary || { cloudName: '', apiKey: '', apiSecret: '' };
                localStorage.setItem(userKey, JSON.stringify(userConfig));
            } else if (!error) {
                // مستخدم جديد نظيف بدون أي صفحات أو مفاتيح سابقة
                userConfig = { pages: [], selectedPageIds: [], metaToken: '', cloudinary: { cloudName: '', apiKey: '', apiSecret: '' } };
                localStorage.setItem(userKey, JSON.stringify(userConfig));
            }
        } catch (err) {
            console.warn('تعذر تحميل إعدادات المستخدم من Supabase:', err);
        }
    }
}

async function openSettingsModal() {
    refreshDriveStatus();
    await loadUserSettings();

    // تعبئة الحقول الخاصة بهذا المستخدم فقط
    inputMetaToken.value = userConfig.metaToken || '';
    if (userConfig.cloudinary) {
        inputCloudName.value = userConfig.cloudinary.cloudName || '';
        inputCloudApiKey.value = userConfig.cloudinary.apiKey || '';
        inputCloudApiSecret.value = userConfig.cloudinary.apiSecret || '';
    }
    const inputSettingsGroqKey = document.getElementById('inputSettingsGroqKey');
    if (inputSettingsGroqKey) {
        inputSettingsGroqKey.value = userConfig.groqApiKey || '';
    }

    metaStatusMsg.style.display = 'none';
    cloudStatusMsg.style.display = 'none';

    // إذا كانت هناك صفحات محفوظة لهذا المستخدم، نعرضها في القائمة
    if (userConfig.pages && userConfig.pages.length > 0) {
        tempDiscoveredPages = [...userConfig.pages];
        renderPagesChecklist(tempDiscoveredPages, userConfig.selectedPageIds || []);
        discoveredPagesContainer.style.display = 'block';
    } else {
        tempDiscoveredPages = [];
        pagesChecklist.innerHTML = '';
        discoveredPagesContainer.style.display = 'none';
    }

    settingsModal.style.display = 'flex';
    loadWebhookInfo();
}

function closeSettingsModal() {
    settingsModal.style.display = 'none';
}

// فحص رمز Meta وجلب الصفحات
btnFetchPages.addEventListener('click', async () => {
    const token = inputMetaToken.value.trim();
    if (!token) {
        showMetaStatus('يرجى لصق رمز Meta Access Token أولاً.', 'error');
        return;
    }

    btnFetchPages.disabled = true;
    btnFetchPagesText.textContent = 'جاري الفحص وجلب الصفحات...';
    metaStatusMsg.style.display = 'none';

    try {
        const res = await fetch('/api/verify-meta', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                metaToken: token,
                userId: currentAuthUser ? currentAuthUser.id : null
            })
        });
        const data = await res.json();

        if (res.ok && data.success) {
            tempDiscoveredPages = data.pages;
            if (tempDiscoveredPages.length === 0) {
                showMetaStatus('الرمز صحيح ولكن لم يتم العثور على أي صفحات فيسبوك تابعة له.', 'error');
                discoveredPagesContainer.style.display = 'none';
            } else {
                showMetaStatus(`🎉 تم التحقق بنجاح! تم العثور على ${tempDiscoveredPages.length} صفحة. حدد الصفحات التي تريد تفعيلها للخدمة يدوياً ثم اضغط حفظ.`, 'success');
                // لا يتم تحديد الصفحات تلقائياً، بل يختار المستخدم بنفسه الصفحات المطلوبة (عدم إضافة الصفحات تلقائياً)
                const currentSelected = (userConfig.selectedPageIds && userConfig.selectedPageIds.length > 0) 
                    ? userConfig.selectedPageIds 
                    : [];
                renderPagesChecklist(tempDiscoveredPages, currentSelected);
                discoveredPagesContainer.style.display = 'block';
            }
        } else {
            showMetaStatus(`خطأ: ${data.message || 'رمز Meta غير صالح.'}`, 'error');
            discoveredPagesContainer.style.display = 'none';
        }
    } catch (err) {
        console.error(err);
        showMetaStatus('تعذر الاتصال بالخادم لفحص الرمز.', 'error');
    } finally {
        btnFetchPages.disabled = false;
        btnFetchPagesText.textContent = '🔍 جلب وفحص الصفحات';
    }
});

function showMetaStatus(msg, type) {
    metaStatusMsg.textContent = msg;
    metaStatusMsg.className = `settings-status-msg ${type}`;
    metaStatusMsg.style.display = 'block';
}

// عرض قائمة الصفحات لاختيار المطلوب منها مع منع تكرار الصفحات المحجوزة
function renderPagesChecklist(pages, selectedIds) {
    pagesChecklist.innerHTML = '';

    // إلغاء أي تكرار مكرر لنفس الصفحة
    const seen = new Set();
    const uniquePages = [];
    (pages || []).forEach(p => {
        if (p && p.id && !seen.has(p.id)) {
            seen.add(p.id);
            uniquePages.push(p);
        }
    });

    uniquePages.forEach(p => {
        const card = document.createElement('label');
        const isClaimed = !!p.alreadyClaimed;
        card.className = 'page-check-card' + (isClaimed ? ' page-claimed-disabled' : '');

        const isChecked = !isClaimed && selectedIds.includes(p.id) ? 'checked' : '';
        const disabledAttr = isClaimed ? 'disabled' : '';
        const fbInfo = `<span class="page-check-platform page-check-fb"><span class="page-check-badge">f</span>فيسبوك: ${escapeHtml(p.name)}</span>`;
        const igInfo = p.instagram
            ? `<span class="page-check-platform page-check-ig"><span class="page-check-badge">IG</span>إنستجرام: @${escapeHtml(p.instagram.username || '')}</span>`
            : '<span class="page-check-platform page-check-ig-missing"><span class="page-check-badge">IG</span>إنستجرام: غير مربوط</span>';
        const avatarHtml = p.picture ? `<img src="${p.picture}" class="page-check-avatar" alt="">` : `<div class="page-check-avatar">📄</div>`;

        const claimedNotice = isClaimed ? `
            <div style="font-size: 11px; color: #ef4444; margin-top: 4px; font-weight: 600; display: flex; align-items: center; gap: 4px;">
                <span>🔒</span>
                <span>مربوطة بالفعل بحساب آخر (${escapeHtml(p.claimedBy || 'مستخدم آخر')}) — ممنوع التكرار</span>
            </div>
        ` : '';

        card.innerHTML = `
            <input type="checkbox" value="${p.id}" ${isChecked} ${disabledAttr} class="chk-page-item">
            ${avatarHtml}
            <div class="page-check-details">
                <span class="page-check-title">${escapeHtml(p.name)}</span>
                ${fbInfo}
                ${igInfo}
                ${claimedNotice}
            </div>
        `;
        pagesChecklist.appendChild(card);
    });
}

// تحديد أو إلغاء تحديد الكل (مع استثناء الصفحات المحجوزة لحساب آخر)
btnToggleAllPages.addEventListener('click', () => {
    const checkboxes = document.querySelectorAll('.chk-page-item:not([disabled])');
    const allChecked = Array.from(checkboxes).every(c => c.checked);
    checkboxes.forEach(c => c.checked = !allChecked);
    btnToggleAllPages.textContent = allChecked ? 'تحديد الكل' : 'إلغاء التحديد';
});

// فحص اتصال Cloudinary
btnTestCloudinary.addEventListener('click', async () => {
    const cloudName = inputCloudName.value.trim();
    const apiKey = inputCloudApiKey.value.trim();
    const apiSecret = inputCloudApiSecret.value.trim();

    if (!cloudName || !apiKey || !apiSecret) {
        cloudStatusMsg.textContent = '⚠️ يرجى إدخال كافة بيانات Cloudinary الثلاثة.';
        cloudStatusMsg.className = 'cloud-status-msg error';
        cloudStatusMsg.style.display = 'block';
        return;
    }

    btnTestCloudinary.disabled = true;
    btnTestCloudinary.textContent = 'جاري الاختبار...';
    cloudStatusMsg.style.display = 'none';

    try {
        const res = await fetch('/api/verify-cloudinary', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cloudName, apiKey, apiSecret })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            cloudStatusMsg.textContent = '✅ الاتصال ناجح 100%!';
            cloudStatusMsg.className = 'cloud-status-msg success';
        } else {
            cloudStatusMsg.textContent = `❌ ${data.message || 'بيانات خاطئة'}`;
            cloudStatusMsg.className = 'cloud-status-msg error';
        }
        cloudStatusMsg.style.display = 'block';
    } catch (e) {
        cloudStatusMsg.textContent = '❌ تعذر اختبار الاتصال';
        cloudStatusMsg.className = 'cloud-status-msg error';
        cloudStatusMsg.style.display = 'block';
    } finally {
        btnTestCloudinary.disabled = false;
        btnTestCloudinary.textContent = '⚡ اختبار اتصال Cloudinary';
    }
});

// حفظ وتطبيق الإعدادات مع منع تكرار الصفحات
btnSaveSettings.addEventListener('click', async () => {
    const selectedIds = Array.from(document.querySelectorAll('.chk-page-item:checked:not([disabled])')).map(c => c.value);
    
    // استبعاد أي صفحات محجوزة لحساب آخر وتفادي أي تكرار لنفس الصفحة
    const seen = new Set();
    const activePages = [];
    tempDiscoveredPages.forEach(p => {
        if (selectedIds.includes(p.id) && !p.alreadyClaimed && !seen.has(p.id)) {
            seen.add(p.id);
            activePages.push(p);
        }
    });

    userConfig.metaToken = inputMetaToken.value.trim();
    userConfig.selectedPageIds = activePages.map(p => p.id);
    userConfig.pages = activePages;
    userConfig.cloudinary = {
        cloudName: inputCloudName.value.trim(),
        apiKey: inputCloudApiKey.value.trim(),
        apiSecret: inputCloudApiSecret.value.trim()
    };

    const inputSettingsGroqKey = document.getElementById('inputSettingsGroqKey');
    if (inputSettingsGroqKey) {
        userConfig.groqApiKey = inputSettingsGroqKey.value.trim();
        const arGroqApiKey = document.getElementById('arGroqApiKey');
        if (arGroqApiKey) arGroqApiKey.value = userConfig.groqApiKey;
    }

    if (currentAuthUser && supabaseClient) {
        btnSaveSettings.disabled = true;
        btnSaveSettings.textContent = 'جاري الحفظ في حسابك...';
        try {
            // حفظ بيانات Cloudinary داخل auto_reply_config الخاصة بهذا المستخدم
            let currentAutoReply = userConfig.autoReplyConfig || {};
            if (typeof currentAutoReply !== 'object') currentAutoReply = {};
            const updatedAutoReply = {
                ...currentAutoReply,
                cloudinary: userConfig.cloudinary
            };
            userConfig.autoReplyConfig = updatedAutoReply;

            const updateData = {
                meta_access_token: userConfig.metaToken,
                selected_pages: activePages,
                auto_reply_config: updatedAutoReply,
                updated_at: new Date().toISOString()
            };
            if (userConfig.groqApiKey !== undefined) {
                updateData.groq_api_key = userConfig.groqApiKey;
            }

            await supabaseClient.from('user_profiles').update(updateData).eq('id', currentAuthUser.id);
        } catch (e) {
            console.error('Failed to save to Supabase:', e);
        } finally {
            btnSaveSettings.disabled = false;
            btnSaveSettings.textContent = '💾 حفظ وتطبيق الإعدادات';
        }
        localStorage.setItem('socialflow_user_' + currentAuthUser.id, JSON.stringify(userConfig));
    }

    closeSettingsModal();
    populateActiveAccounts();
    showAlert('🎉 تم حفظ صفحات وإعدادات حسابك بنجاح!', 'success');
});

// زر حذف وفصل الصفحات يدوياً من الحساب الحالي
const btnClearAllPages = document.getElementById('btnClearAllPages');
if (btnClearAllPages) {
    btnClearAllPages.addEventListener('click', async () => {
        if (!confirm('هل أنت متأكد من رغبتك في حذف وفصل كافة الصفحات المربوطة بهذا الجيميل؟ لن تتأثر أي حسابات أخرى.')) {
            return;
        }
        tempDiscoveredPages = [];
        pagesChecklist.innerHTML = '';
        discoveredPagesContainer.style.display = 'none';
        inputMetaToken.value = '';
        userConfig.pages = [];
        userConfig.selectedPageIds = [];
        userConfig.metaToken = '';

        if (currentAuthUser && supabaseClient) {
            try {
                await supabaseClient.from('user_profiles').update({
                    meta_access_token: null,
                    selected_pages: [],
                    updated_at: new Date().toISOString()
                }).eq('id', currentAuthUser.id);
            } catch (e) {
                console.error('Error clearing pages in Supabase:', e);
            }
            localStorage.setItem('socialflow_user_' + currentAuthUser.id, JSON.stringify(userConfig));
        }

        populateActiveAccounts();
        showAlert('🗑️ تم حذف وفصل جميع الصفحات والمفاتيح من حسابك بنجاح!', 'success');
    });
}

// إغلاق المودال عند الضغط على أزرار الإلغاء أو الخلفية
btnOpenSettings.addEventListener('click', openSettingsModal);
btnQuickManagePages.addEventListener('click', openSettingsModal);
btnCloseSettings.addEventListener('click', closeSettingsModal);
btnCancelSettings.addEventListener('click', closeSettingsModal);
settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) closeSettingsModal();
});

// تحميل بيانات الويبهوك التلقائية
async function loadWebhookInfo() {
    try {
        const res = await fetch('/api/webhook-info');
        const data = await res.json();
        if (data && data.success) {
            webhookCallbackUrl.value = data.callbackUrl;
            webhookVerifyToken.value = data.verifyToken;
        }
    } catch {
        webhookCallbackUrl.value = `${window.location.origin}/api/webhook`;
        webhookVerifyToken.value = 'socialflow_webhook_2026';
    }
}

function setupCopyButton(btn, input) {
    if (!btn || !input) return;
    btn.addEventListener('click', () => {
        navigator.clipboard.writeText(input.value).then(() => {
            const originalText = btn.textContent;
            btn.textContent = '✓ تم النسخ!';
            btn.classList.add('copied');
            setTimeout(() => {
                btn.textContent = originalText;
                btn.classList.remove('copied');
            }, 2000);
        }).catch(() => {
            input.select();
            document.execCommand('copy');
            btn.textContent = '✓ تم النسخ!';
            btn.classList.add('copied');
            setTimeout(() => {
                btn.textContent = '📋 نسخ';
                btn.classList.remove('copied');
            }, 2000);
        });
    });
}
setupCopyButton(btnCopyWebhookUrl, webhookCallbackUrl);
setupCopyButton(btnCopyWebhookToken, webhookVerifyToken);

// إعدادات حارس تنشيط Supabase (Keep-Alive Cron UI)
const btnCopyKeepAliveUrl = document.getElementById('btnCopyKeepAliveUrl');
const keepAliveUrl = document.getElementById('keepAliveUrl');
const btnTestKeepAlive = document.getElementById('btnTestKeepAlive');
const keepAliveStatusText = document.getElementById('keepAliveStatusText');

if (btnCopyKeepAliveUrl && keepAliveUrl) {
    setupCopyButton(btnCopyKeepAliveUrl, keepAliveUrl);
}

if (btnTestKeepAlive) {
    btnTestKeepAlive.addEventListener('click', async () => {
        btnTestKeepAlive.disabled = true;
        btnTestKeepAlive.textContent = '⏳ جاري تنشيط Supabase...';
        if (keepAliveStatusText) keepAliveStatusText.style.display = 'none';

        try {
            const res = await fetch('/api/cron/keep-alive');
            const data = await res.json();
            if (data.success) {
                if (keepAliveStatusText) {
                    keepAliveStatusText.style.display = 'inline-block';
                    keepAliveStatusText.innerHTML = `✅ <strong>قاعدة البيانات نشطة ومستيقظة!</strong> (زمن الاستجابة: <span style="color: #38bdf8;">${data.latency || 'سريع'}</span> | الحسابات: ${data.userCount || 0})`;
                }
            } else {
                if (keepAliveStatusText) {
                    keepAliveStatusText.style.display = 'inline-block';
                    keepAliveStatusText.innerHTML = `⚠️ <span style="color: #ef4444;">${data.error || data.message || 'تعذر التنشيط'}</span>`;
                }
            }
        } catch (err) {
            if (keepAliveStatusText) {
                keepAliveStatusText.style.display = 'inline-block';
                keepAliveStatusText.innerHTML = `❌ <span style="color: #ef4444;">تعذر الاتصال بالخادم: ${err.message}</span>`;
            }
        } finally {
            btnTestKeepAlive.disabled = false;
            btnTestKeepAlive.textContent = '⚡ اختبار تنشيط Supabase فوراً';
        }
    });
}

// ملء قائمة الاختيار بالصفحات المفعلة لهذا الحساب فقط مع ضمان عدم تكرار أي صفحة
function populateActiveAccounts() {
    let activePages = [];

    if (userConfig.pages && userConfig.pages.length > 0) {
        const allowedIds = userConfig.selectedPageIds || [];
        activePages = userConfig.pages.filter(p => allowedIds.includes(p.id));
        if (activePages.length === 0 && allowedIds.length === 0) {
            activePages = userConfig.pages;
        }
    }

    // تنظيف وضمان عدم تكرار أي صفحة مطلقاً
    const seen = new Set();
    const uniquePages = [];
    activePages.forEach(p => {
        if (p && p.id && !seen.has(p.id)) {
            seen.add(p.id);
            uniquePages.push(p);
        }
    });
    activePages = uniquePages;

    if (activePages.length > 0) {
        if (onboardingBanner) onboardingBanner.style.display = 'none';
        currentAccounts = activePages;
        pageSelector.innerHTML = '';
        if (arTargetPageSelector) {
            const currentSelected = arTargetPageSelector.value;
            arTargetPageSelector.innerHTML = '<option value="">⚙️ الإعدادات العامة الافتراضية (Global Default)</option>';
            currentAccounts.forEach(acc => {
                const opt = document.createElement('option');
                opt.value = acc.id;
                const hasIg = acc.instagram ? ' 📸 (مربوط بانستجرام)' : '';
                opt.textContent = `🏢 صفحة: ${acc.name}${hasIg}`;
                arTargetPageSelector.appendChild(opt);
            });
            if (currentSelected && Array.from(arTargetPageSelector.options).some(o => o.value === currentSelected)) {
                arTargetPageSelector.value = currentSelected;
            } else if (currentAccounts.length > 0) {
                arTargetPageSelector.value = currentAccounts[0].id;
            }
        }

        currentAccounts.forEach(acc => {
            const opt = document.createElement('option');
            opt.value = acc.id;
            const hasIg = acc.instagram ? ' 📸 (مربوط بانستجرام)' : '';
            opt.textContent = `${acc.name}${hasIg}`;
            pageSelector.appendChild(opt);
        });
        updateMockupHeader();
        headerStatusText.textContent = `🟢 متصل: ${currentAccounts.length} صفحة مفعلة`;
    } else {
        renderEmptyAccountsState();
    }

    function renderEmptyAccountsState() {
        currentAccounts = [];
        if (onboardingBanner) onboardingBanner.style.display = 'flex';
        pageSelector.innerHTML = '<option value="">⚠️ لم تقم بربط صفحاتك بعد — اضغط هنا لربط الحساب</option>';
        if (arTargetPageSelector) {
            arTargetPageSelector.innerHTML = '<option value="">⚙️ الإعدادات العامة الافتراضية (Global Default)</option>';
        }
        headerStatusText.textContent = '⚪ غير متصل (بانتظار ربط الحساب)';
        mockupProfileName.textContent = 'اسم صفحتك هنا';
        mockupAvatar.innerHTML = '👤';
    }
}

// فتح نافذة الإعدادات عند الضغط على زر الترحيب أو القائمة الفارغة
if (btnBannerConnect) {
    btnBannerConnect.addEventListener('click', openSettingsModal);
}
pageSelector.addEventListener('click', () => {
    if (currentAccounts.length === 0) {
        openSettingsModal();
    }
});


// دالة تحديث اسم ولوجو المنصة في المعاينة الحية
function updateMockupHeader() {
    const selectedId = pageSelector.value;
    const account = currentAccounts.find(a => a.id === selectedId);

    if (!account) return;

    if (activePlatform === 'facebook') {
        mockupProfileName.textContent = account.name;
        if (account.picture) {
            mockupAvatar.innerHTML = `<img src="${account.picture}" alt="${account.name}">`;
        } else {
            mockupAvatar.innerHTML = '👤';
        }
    } else if (activePlatform === 'instagram') {
        if (account.instagram) {
            mockupProfileName.textContent = `@${account.instagram.username}`;
            if (account.instagram.picture) {
                mockupAvatar.innerHTML = `<img src="${account.instagram.picture}" alt="${account.instagram.username}">`;
            } else if (account.picture) {
                mockupAvatar.innerHTML = `<img src="${account.picture}" alt="${account.name}">`;
            } else {
                mockupAvatar.innerHTML = '📸';
            }
        } else {
            mockupProfileName.textContent = `${account.name} (غير مربوط بانستجرام)`;
            if (account.picture) {
                mockupAvatar.innerHTML = `<img src="${account.picture}" alt="${account.name}">`;
            } else {
                mockupAvatar.innerHTML = '📸';
            }
        }
    }
}

pageSelector.addEventListener('change', () => {
    updateMockupHeader();
    if (arTargetPageSelector && pageSelector.value) {
        arTargetPageSelector.value = pageSelector.value;
        loadAutoReplyConfigUI(pageSelector.value);
    }
});

// ========================================================
// 🤖 وظائف وإدارة الرد التلقائي الذكي للعملاء (Multi-Client AI Bot)
// ========================================================

const STORAGE_AUTOREPLY_KEY = 'socialflow_autoreply_client_config';
let currentSelectedTargetPostIds = new Set();
let isDeepCrawlingActive = false;

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// ----------------------------------------------------
// 1. مكرر قائمة الخدمات والمنتجات وعروض الأسعار (Services Repeater)
// ----------------------------------------------------
function renderServicesList(services = []) {
    if (!servicesListContainer) return;
    servicesListContainer.innerHTML = '';

    if (!Array.isArray(services) || services.length === 0) {
        addServiceRow({ name: '', price: '', details: '' });
        return;
    }

    services.forEach(item => {
        addServiceRow(item);
    });
}

function addServiceRow(data = { name: '', price: '', details: '' }) {
    if (!servicesListContainer) return;

    const row = document.createElement('div');
    row.className = 'service-repeater-card';
    row.innerHTML = `
        <div class="repeater-row-top">
            <input type="text" class="settings-input service-name" placeholder="اسم الخدمة أو المنتج (مثال: تنظيف وتبييض الأسنان)" value="${escapeHtml(data.name || '')}">
            <input type="text" class="settings-input service-price" placeholder="السعر (اختياري: 1500 ج)" value="${escapeHtml(data.price || '')}">
            <button type="button" class="btn-del-repeater" title="حذف الخدمة">🗑️</button>
        </div>
        <div>
            <textarea rows="2" class="settings-input text-area service-details" placeholder="تفاصيل ومميزات الخدمة وشروط الاستفادة منها...">${escapeHtml(data.details || '')}</textarea>
        </div>
    `;

    const btnDel = row.querySelector('.btn-del-repeater');
    btnDel.addEventListener('click', () => {
        const totalRows = servicesListContainer.querySelectorAll('.service-repeater-card').length;
        if (totalRows <= 1) {
            // تفريغ الحقول فقط إذا كان السطر الوحيد
            row.querySelector('.service-name').value = '';
            row.querySelector('.service-price').value = '';
            row.querySelector('.service-details').value = '';
        } else {
            row.remove();
        }
    });

    servicesListContainer.appendChild(row);
}

function collectServicesData() {
    if (!servicesListContainer) return [];
    const rows = servicesListContainer.querySelectorAll('.service-repeater-card');
    const list = [];
    rows.forEach(r => {
        const name = r.querySelector('.service-name')?.value.trim() || '';
        const price = r.querySelector('.service-price')?.value.trim() || '';
        const details = r.querySelector('.service-details')?.value.trim() || '';
        if (name || price || details) {
            list.push({ name, price, details });
        }
    });
    return list;
}

// ----------------------------------------------------
// 2. مكرر أرقام الهواتف والواتساب (Phones Repeater) ودالة تحويل روابط الواتساب التلقائية
// ----------------------------------------------------
function formatWhatsAppLink(input) {
    if (!input || typeof input !== 'string') return '';
    let clean = input.trim();
    if (clean.startsWith('http://') || clean.startsWith('https://')) return clean;
    if (clean.includes('wa.me/')) return 'https://' + clean.replace(/^https?:\/\//, '');
    let digits = clean.replace(/[^0-9]/g, '');
    if (!digits) return clean;
    if (digits.startsWith('01') && digits.length === 11) {
        digits = '20' + digits.substring(1);
    }
    return `https://wa.me/${digits}`;
}

function renderPhonesList(phones = []) {
    if (!phonesListContainer) return;
    phonesListContainer.innerHTML = '';

    const currentCall = arCallPhoneInput ? arCallPhoneInput.value.trim() : '';
    const currentWa = arWhatsappPhoneInput ? arWhatsappPhoneInput.value.trim() : '';
    const currentWaLink = formatWhatsAppLink(currentWa);

    const extraPhones = (Array.isArray(phones) ? phones : []).filter(p => {
        const str = String(p).trim();
        return str && str !== currentCall && str !== currentWa && str !== currentWaLink;
    });

    extraPhones.forEach(p => addPhoneRow(p));
}

function addPhoneRow(phone = '') {
    if (!phonesListContainer) return;

    const row = document.createElement('div');
    row.className = 'phone-repeater-row';
    row.innerHTML = `
        <input type="text" class="settings-input phone-number-input" placeholder="رقم هاتف إضافي (مثال: 01012345678)" value="${escapeHtml(phone || '')}">
        <button type="button" class="btn-del-repeater" title="حذف الرقم">✕</button>
    `;

    const btnDel = row.querySelector('.btn-del-repeater');
    btnDel.addEventListener('click', () => {
        row.remove();
    });

    phonesListContainer.appendChild(row);
}

function collectPhonesData() {
    const result = [];
    const callVal = arCallPhoneInput ? arCallPhoneInput.value.trim() : '';
    const waVal = arWhatsappPhoneInput ? arWhatsappPhoneInput.value.trim() : '';
    const waLink = formatWhatsAppLink(waVal);

    if (callVal) result.push(callVal);
    if (waLink && !result.includes(waLink)) result.push(waLink);

    if (phonesListContainer) {
        const inputs = phonesListContainer.querySelectorAll('.phone-number-input');
        inputs.forEach(inp => {
            const val = inp.value.trim();
            if (val && !result.includes(val)) result.push(val);
        });
    }
    return result;
}

// ----------------------------------------------------
// ----------------------------------------------------
// 3. مكرر روابط منصات السوشيال ميديا (Social Links Repeater)
// ----------------------------------------------------
function cleanSocialUrl(url = '') {
    if (!url) return '';
    let cleaned = String(url).trim();
    // إزالة أي سلاشات زائدة في البداية مثل /https://...
    cleaned = cleaned.replace(/^\/+/, '');
    return cleaned;
}

function detectPlatformFromUrl(url = '') {
    const u = String(url).toLowerCase();
    if (u.includes('facebook.com') || u.includes('fb.com') || u.includes('fb.watch')) return 'فيسبوك';
    if (u.includes('instagram.com') || u.includes('instagr.am')) return 'انستجرام';
    if (u.includes('linkedin.com')) return 'لينكد إن';
    if (u.includes('x.com') || u.includes('twitter.com')) return 'منصة إكس';
    if (u.includes('tiktok.com')) return 'تيك توك';
    if (u.includes('youtube.com') || u.includes('youtu.be')) return 'يوتيوب';
    if (u.includes('wa.me') || u.includes('whatsapp.com')) return 'واتساب';
    return null;
}

function normalizePlatform(platform = '', url = '') {
    const fromUrl = detectPlatformFromUrl(url);
    if (fromUrl) return fromUrl;
    const p = String(platform).trim().toLowerCase();
    if (p.includes('facebook') || p.includes('فيسبوك') || p.includes('fb')) return 'فيسبوك';
    if (p.includes('instagram') || p.includes('انستجرام') || p.includes('انستا')) return 'انستجرام';
    if (p.includes('linkedin') || p.includes('لينكد')) return 'لينكد إن';
    if (p.includes('twitter') || p.includes('تويتر') || p.includes('إكس') || p === 'x') return 'منصة إكس';
    if (p.includes('tiktok') || p.includes('تيك')) return 'تيك توك';
    if (p.includes('youtube') || p.includes('يوتيوب')) return 'يوتيوب';
    if (p.includes('whatsapp') || p.includes('واتساب') || p.includes('واتس')) return 'واتساب';
    if (p.includes('site') || p.includes('موقع') || p.includes('web')) return 'موقع إلكتروني';
    return 'فيسبوك';
}

function renderSocialLinks(links = []) {
    if (!socialLinksContainer) return;
    socialLinksContainer.innerHTML = '';

    if (!Array.isArray(links) || links.length === 0) {
        addSocialRow({ platform: 'فيسبوك', url: '' });
        return;
    }

    links.forEach(l => addSocialRow(l));
}

function addSocialRow(item = { platform: 'فيسبوك', url: '' }) {
    if (!socialLinksContainer) return;

    const cleanedUrl = cleanSocialUrl(item.url || '');
    const activePlatform = normalizePlatform(item.platform, cleanedUrl);

    const row = document.createElement('div');
    row.className = 'social-repeater-row';
    row.innerHTML = `
        <select class="settings-select social-select">
            <option value="فيسبوك" ${activePlatform === 'فيسبوك' ? 'selected' : ''}>📘 فيسبوك</option>
            <option value="انستجرام" ${activePlatform === 'انستجرام' ? 'selected' : ''}>📸 انستجرام</option>
            <option value="واتساب" ${activePlatform === 'واتساب' ? 'selected' : ''}>💬 واتساب</option>
            <option value="تيك توك" ${activePlatform === 'تيك توك' ? 'selected' : ''}>🎵 تيك توك</option>
            <option value="يوتيوب" ${activePlatform === 'يوتيوب' ? 'selected' : ''}>▶️ يوتيوب</option>
            <option value="لينكد إن" ${activePlatform === 'لينكد إن' ? 'selected' : ''}>💼 لينكد إن</option>
            <option value="منصة إكس" ${activePlatform === 'منصة إكس' ? 'selected' : ''}>✖️ منصة X</option>
            <option value="موقع إلكتروني" ${activePlatform === 'موقع إلكتروني' ? 'selected' : ''}>🌐 موقع إلكتروني</option>
            <option value="أخرى" ${activePlatform === 'أخرى' ? 'selected' : ''}>🔗 أخرى</option>
        </select>
        <input type="url" class="settings-input social-url-input" placeholder="https://..." value="${escapeHtml(cleanedUrl)}">
        <button type="button" class="btn-del-repeater" title="حذف الرابط">✕</button>
    `;

    const selectEl = row.querySelector('.social-select');
    const inputEl = row.querySelector('.social-url-input');

    // كشف تلقائي فوري للمنصة عند كتابة أو لصق الرابط + إزالة أي سلاش زائد في البداية
    inputEl.addEventListener('input', () => {
        const cleaned = cleanSocialUrl(inputEl.value);
        if (cleaned !== inputEl.value) {
            inputEl.value = cleaned;
        }
        const detected = detectPlatformFromUrl(cleaned);
        if (detected && selectEl) {
            selectEl.value = detected;
        }
    });

    const btnDel = row.querySelector('.btn-del-repeater');
    btnDel.addEventListener('click', () => {
        const count = socialLinksContainer.querySelectorAll('.social-repeater-row').length;
        if (count <= 1) {
            row.querySelector('.social-url-input').value = '';
        } else {
            row.remove();
        }
    });

    socialLinksContainer.appendChild(row);
}

function collectSocialData() {
    if (!socialLinksContainer) return [];
    const rows = socialLinksContainer.querySelectorAll('.social-repeater-row');
    const result = [];
    rows.forEach(r => {
        const platform = r.querySelector('.social-select')?.value || 'رابط';
        const url = cleanSocialUrl(r.querySelector('.social-url-input')?.value || '');
        if (url) {
            result.push({ platform, url });
        }
    });
    return result;
}

// ----------------------------------------------------
// 4. جلب وعرض منشورات الصفحة لتحديد نطاق الخدمة (Target Posts Scope)
// ----------------------------------------------------
async function loadPagePostsUI(pageId) {
    if (!postsChecklistContainer) return;
    const targetId = pageId || (arTargetPageSelector ? arTargetPageSelector.value : '') || (pageSelector ? pageSelector.value : '');

    if (!targetId) {
        postsChecklistContainer.innerHTML = '<div class="loading-posts-hint">⚠️ يرجى تحديد صفحة أولاً لجلب منشوراتها.</div>';
        return;
    }

    postsChecklistContainer.innerHTML = '<div class="loading-posts-hint">⏳ جاري جلب منشورات الصفحة...</div>';

    try {
        const res = await fetch(`/api/page-posts?pageId=${encodeURIComponent(targetId)}`);
        const data = await res.json();

        if (data.success && Array.isArray(data.posts) && data.posts.length > 0) {
            renderPostsChecklist(data.posts);
        } else {
            postsChecklistContainer.innerHTML = '<div class="loading-posts-hint">لا توجد منشورات منشورة لهذه الصفحة بعد. عند عدم تحديد أي منشور، سيتم تطبيق الخدمة على كافة المنشورات تلقائياً.</div>';
        }
    } catch (err) {
        console.error('Error in loadPagePostsUI:', err);
        postsChecklistContainer.innerHTML = `<div class="loading-posts-hint">تعذر جلب المنشورات (${escapeHtml(err.message)}). ستعمل الخدمة على كافة المنشورات بشكل افتراضي.</div>`;
    }
}

function renderPostsChecklist(posts) {
    if (!postsChecklistContainer) return;
    postsChecklistContainer.innerHTML = '';

    posts.forEach(p => {
        const isChecked = currentSelectedTargetPostIds.has(p.id);
        const item = document.createElement('label');
        item.className = `post-checklist-item ${isChecked ? 'selected' : ''}`;
        
        const dateStr = p.createdTime ? new Date(p.createdTime).toLocaleDateString('ar-EG', { month: 'short', day: 'numeric' }) : '';
        const thumbHtml = p.picture ? `<img src="${p.picture}" class="post-thumb" alt="Post">` : `<div class="post-thumb" style="display:flex;align-items:center;justify-content:center;color:#666;font-size:16px;">📝</div>`;

        item.innerHTML = `
            <input type="checkbox" value="${p.id}" ${isChecked ? 'checked' : ''} style="margin-top: 4px; accent-color: #3b82f6;">
            ${thumbHtml}
            <div class="post-info-box">
                <span class="post-caption-snippet" title="${escapeHtml(p.caption)}">${escapeHtml(p.caption)}</span>
                <span class="post-date-tag">📅 ${dateStr}</span>
            </div>
        `;

        const chk = item.querySelector('input[type="checkbox"]');
        chk.addEventListener('change', () => {
            if (chk.checked) {
                currentSelectedTargetPostIds.add(p.id);
                item.classList.add('selected');
            } else {
                currentSelectedTargetPostIds.delete(p.id);
                item.classList.remove('selected');
            }
        });

        postsChecklistContainer.appendChild(item);
    });
}

// ----------------------------------------------------
// 5. فحص الـ 4 صفحات بفاصل 60 ثانية (4-Stage Deep Website Crawler)
// ----------------------------------------------------
async function startDeepCrawl() {
    if (isDeepCrawlingActive) return;

    const rawUrl = arWebsiteUrl ? arWebsiteUrl.value.trim() : '';
    if (!rawUrl) {
        showScrapeStatus('يرجى إدخال رابط الموقع أولاً (مثال: https://mywebsite.com)', 'error');
        if (arWebsiteUrl) arWebsiteUrl.focus();
        return;
    }

    if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
        showScrapeStatus('يجب أن يبدأ رابط الموقع بـ https:// أو http://', 'error');
        return;
    }

    const crawlApiKey = arGroqApiKey ? arGroqApiKey.value.trim() : (userConfig.groqApiKey || '');
    if (!crawlApiKey) {
        showScrapeStatus('⚠️ يرجى إدخال مفتاح Groq API الخاص بك أولاً في الحقل أدناه لبدء فحص وتحليل الموقع.', 'error');
        if (arGroqApiKey) arGroqApiKey.focus();
        return;
    }

    isDeepCrawlingActive = true;
    if (btnStartDeepCrawl) btnStartDeepCrawl.disabled = true;
    if (deepCrawlProgressWrapper) deepCrawlProgressWrapper.style.display = 'block';

    // إعادة تعيين المؤشرات
    resetCrawlerPills();
    updateCrawlerProgress(0, 'جاري تهيئة الفحص الذكي للـ 4 صفحات...');

    const stages = [
        { type: 'home', pill: stepPillHome, label: 'الصفحة الرئيسية', pct: 25 },
        { type: 'services', pill: stepPillServices, label: 'صفحة الخدمات والمنتجات', pct: 50 },
        { type: 'about', pill: stepPillAbout, label: 'صفحة من نحن والخبرات', pct: 75 },
        { type: 'contact', pill: stepPillContact, label: 'صفحة تواصل معنا وبيانات الاتصال', pct: 100 }
    ];

    try {
        for (let i = 0; i < stages.length; i++) {
            const stage = stages[i];

            // 1. تنشيط مؤشر المرحلة
            setCrawlerPillState(stage.pill, 'active');
            updateCrawlerProgress(stage.pct - 15, `جاري فحص وتحليل: ${stage.label}...`);

            // 2. طلب الفحص من السيرفر
            const apiKey = arGroqApiKey ? arGroqApiKey.value.trim() : '';
            const res = await fetch('/api/autoreply/scrape-page', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ baseUrl: rawUrl, pageType: stage.type, groqApiKey: apiKey })
            });

            const data = await res.json();
            if (data.success && data.data) {
                applyCrawledDataToUI(stage.type, data.data);
            }

            // إتمام المرحلة
            setCrawlerPillState(stage.pill, 'done');
            const tokensMsg = data.tokensUsed ? ` (${data.tokensUsed} توكن • استهلاك آمن تحت 8,000 Max Tokens)` : '';
            updateCrawlerProgress(stage.pct, `اكتمل التحليل العميق لـ: ${stage.label}${tokensMsg}`);

            // 3. إذا لم تكن هذه آخر مرحلة، نبدأ عداد الانتظار 60 ثانية لتصفير كوتا Groq وضمان عدم تجاوز الحد
            if (i < stages.length - 1) {
                const nextStage = stages[i + 1];
                setCrawlerPillState(nextStage.pill, 'waiting');
                await runCrawlerCountdown(60, `تم التحليل الاستقصائي لـ ${stage.label}. ننتظر دقيقة كاملة (60 ثانية) لتصفير كوتا Groq وضمان عدم تجاوز 8,000 Max Tokens قبل بدء ${nextStage.label}...`);
            }
        }

        // نجاح الفحص بالكامل
        updateCrawlerProgress(100, '🎉 اكتمل فحص الصفحات الـ 4 بنجاح! تم استخراج كافة الخدمات وبيانات التواصل.');
        showScrapeStatus('🎉 تم فحص الصفحات الـ 4 واستخراج الخدمات وبيانات التواصل بنجاح! جاري توليد برومبت النظام المخصص...', 'success');

        // صياغة برومبت النظام تلقائياً بعد اكتمال الفحص
        await generateCustomPromptUI();

    } catch (err) {
        console.error('Error in startDeepCrawl:', err);
        showScrapeStatus('حدث خطأ أثناء فحص الصفحات: ' + err.message, 'error');
    } finally {
        isDeepCrawlingActive = false;
        if (btnStartDeepCrawl) {
            btnStartDeepCrawl.disabled = false;
            btnStartDeepCrawl.innerHTML = '<span class="btn-icon">🚀</span><span>بدء الفحص والتحليل الذكي (4 صفحات)</span>';
        }
    }
}

function resetCrawlerPills() {
    [stepPillHome, stepPillServices, stepPillAbout, stepPillContact].forEach(p => {
        if (!p) return;
        p.className = 'crawler-step-pill';
        const icon = p.querySelector('.step-status-icon');
        if (icon) icon.textContent = '⚪';
    });
}

function setCrawlerPillState(pill, state) {
    if (!pill) return;
    pill.className = `crawler-step-pill ${state}`;
    const icon = pill.querySelector('.step-status-icon');
    if (icon) {
        if (state === 'active') icon.textContent = '⏳';
        else if (state === 'waiting') icon.textContent = '⏱️';
        else if (state === 'done') icon.textContent = '✅';
        else icon.textContent = '⚪';
    }
}

function updateCrawlerProgress(pct, statusText) {
    if (crawlerProgressBar) crawlerProgressBar.style.width = `${pct}%`;
    if (crawlerProgressPercent) crawlerProgressPercent.textContent = `${pct}%`;
    if (crawlerStatusText) crawlerStatusText.textContent = statusText;
}

function runCrawlerCountdown(seconds, message) {
    return new Promise(resolve => {
        if (crawlerCountdownCard) crawlerCountdownCard.style.display = 'flex';
        let remaining = seconds;
        if (crawlerSecondsLeft) crawlerSecondsLeft.textContent = remaining;
        if (crawlerStatusText) crawlerStatusText.textContent = message;

        const interval = setInterval(() => {
            remaining--;
            if (crawlerSecondsLeft) crawlerSecondsLeft.textContent = remaining;

            if (remaining <= 0) {
                clearInterval(interval);
                if (crawlerCountdownCard) crawlerCountdownCard.style.display = 'none';
                resolve();
            }
        }, 1000);
    });
}

function cleanEmptyInitialPhoneRow() {
    if (!phonesListContainer) return;
    const rows = phonesListContainer.querySelectorAll('.phone-repeater-row');
    if (rows.length > 1) {
        const firstInput = rows[0].querySelector('.phone-number-input');
        if (firstInput && !firstInput.value.trim()) {
            rows[0].remove();
        }
    }
}

function cleanEmptyInitialSocialRow() {
    if (!socialLinksContainer) return;
    const rows = socialLinksContainer.querySelectorAll('.social-repeater-row');
    if (rows.length > 1) {
        const firstUrl = rows[0].querySelector('.social-url-input');
        if (firstUrl && !firstUrl.value.trim()) {
            rows[0].remove();
        }
    }
}

function applyCrawledDataToUI(pageType, data) {
    if (!data) return;

    if (pageType === 'home') {
        if (arProjectName && data.projectName) {
            arProjectName.value = data.projectName;
        }
        if (arNiche && (data.niche || data.overview)) {
            let fullNiche = data.niche || '';
            if (data.overview && !fullNiche.includes(data.overview)) {
                fullNiche = fullNiche ? `${fullNiche} | ${data.overview}` : data.overview;
            }
            if (data.slogan && !fullNiche.includes(data.slogan)) {
                fullNiche = `[${data.slogan}] - ${fullNiche}`;
            }
            arNiche.value = fullNiche;
        }
    } else if (pageType === 'services') {
        if (Array.isArray(data.services) && data.services.length > 0) {
            renderServicesList(data.services);
        }
    } else if (pageType === 'about') {
        // تعميق هوية الشركة بإضافة قصة التأسيس ونقاط القوة المكتشفة
        if (arNiche && (data.companyStory || data.strengths)) {
            let extra = '';
            if (data.companyStory && !arNiche.value.includes(data.companyStory)) {
                extra += ` [نبذة وخبرات: ${data.companyStory}]`;
            }
            if (Array.isArray(data.strengths) && data.strengths.length > 0) {
                const strJoined = data.strengths.slice(0, 3).join('، ');
                if (!arNiche.value.includes(strJoined)) {
                    extra += ` [مميزاتنا: ${strJoined}]`;
                }
            }
            if (extra) {
                arNiche.value = (arNiche.value + extra).substring(0, 1000);
            }
        }
    } else if (pageType === 'contact') {
        if (arCallPhoneInput && data.callPhone && !arCallPhoneInput.value) {
            arCallPhoneInput.value = data.callPhone;
        }
        if (arWhatsappPhoneInput && data.whatsapp && !arWhatsappPhoneInput.value) {
            arWhatsappPhoneInput.value = data.whatsapp;
        }
    }

    // دمج أرقام الهواتف والواتساب المكتشفة في محتوى أو فوتر أي صفحة تلقائياً
    if (Array.isArray(data.phones) && data.phones.length > 0) {
        if (arCallPhoneInput && !arCallPhoneInput.value && data.phones[0]) {
            arCallPhoneInput.value = data.phones[0];
        }
        if (arWhatsappPhoneInput && !arWhatsappPhoneInput.value) {
            const waCandidate = data.phones.find(p => String(p).includes('wa.me') || String(p).startsWith('01'));
            if (waCandidate) arWhatsappPhoneInput.value = waCandidate;
        }

        const existingPhones = new Set(collectPhonesData());
        data.phones.forEach(p => {
            const cleanP = String(p).trim();
            if (cleanP && !existingPhones.has(cleanP)) {
                addPhoneRow(cleanP);
                existingPhones.add(cleanP);
            }
        });
        cleanEmptyInitialPhoneRow();
    }

    // دمج البريد الإلكتروني المكتشف في الفوتر أو المحتوى
    if (arEmailInput && data.email && !arEmailInput.value.trim()) {
        arEmailInput.value = data.email.trim();
    }

    // دمج روابط السوشيال ميديا المكتشفة بالفوتر
    if (Array.isArray(data.socialLinks) && data.socialLinks.length > 0) {
        const existingUrls = new Set(collectSocialData().map(s => cleanSocialUrl(s.url)));
        data.socialLinks.forEach(item => {
            const rawUrl = item?.url || (typeof item === 'string' ? item : '');
            const cleaned = cleanSocialUrl(rawUrl);
            if (cleaned && !existingUrls.has(cleaned)) {
                addSocialRow({ platform: item.platform || 'فيسبوك', url: cleaned });
                existingUrls.add(cleaned);
            }
        });
        cleanEmptyInitialSocialRow();
    }
}

function showScrapeStatus(msg, type) {
    if (!scrapeStatus) return;
    scrapeStatus.textContent = msg;
    scrapeStatus.style.display = 'block';
    scrapeStatus.className = `scrape-status-box ${type}`;
}

// ----------------------------------------------------
// 6. توليد برومبت النظام المخصص بالذكاء الاصطناعي (Custom System Prompt Builder)
// ----------------------------------------------------
async function generateCustomPromptUI() {
    const projectName = arProjectName ? arProjectName.value.trim() : '';
    const niche = arNiche ? arNiche.value.trim() : '';
    const services = collectServicesData();
    const phones = collectPhonesData();
    const email = arEmailInput ? arEmailInput.value.trim() : '';
    const socialLinks = collectSocialData();
    const groqApiKey = arGroqApiKey ? arGroqApiKey.value.trim() : (userConfig.groqApiKey || '');
    if (!groqApiKey) {
        showSaveConfigStatus('⚠️ يرجى إدخال مفتاح Groq API الخاص بك أولاً في الحقل أدناه لتوليد البرومبت.', 'error');
        if (arGroqApiKey) arGroqApiKey.focus();
        return;
    }

    if (btnGenerateCustomPrompt) {
        btnGenerateCustomPrompt.disabled = true;
        if (btnGeneratePromptText) btnGeneratePromptText.textContent = '⏳ جاري تحليل البيانات وصياغة برومبت النظام المخصص...';
    }

    try {
        const res = await fetch('/api/autoreply/generate-prompt', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                projectName,
                niche,
                services,
                phones,
                email,
                socialLinks,
                groqApiKey
            })
        });

        const data = await res.json();
        if (data.success && data.customPrompt) {
            if (arCustomSystemPrompt) {
                arCustomSystemPrompt.value = data.customPrompt;
                arCustomSystemPrompt.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            showAlert('✨ تم توليد برومبت النظام المخصص بنجاح! راجعه ثم اضغط حفظ.', 'success');
        } else {
            showAlert('❌ تعذر توليد البرومبت: ' + (data.message || 'خطأ غير معروف'), 'error');
        }
    } catch (err) {
        console.error('Error in generateCustomPromptUI:', err);
        showAlert('تعذر الاتصال بالخادم لتوليد البرومبت: ' + err.message, 'error');
    } finally {
        if (btnGenerateCustomPrompt) {
            btnGenerateCustomPrompt.disabled = false;
            if (btnGeneratePromptText) btnGeneratePromptText.textContent = 'إرسال إلى الذكاء الاصطناعي لتحليل البيانات وتوليد البرومبت';
        }
    }
}

// ----------------------------------------------------
// 7. تحميل وحفظ إعدادات وقاعدة معرفة المشروع (Per-Page Config)
// ----------------------------------------------------
async function loadAutoReplyConfigUI(pageId) {
    const targetPageId = pageId !== undefined ? pageId : (arTargetPageSelector ? arTargetPageSelector.value : '');

    let config = null;
    const userAutoReply = (userConfig && userConfig.autoReplyConfig) ? userConfig.autoReplyConfig : {};

    // 1. أولاً: إذا تم اختيار صفحة محددة، نفحص إعدادات تلك الصفحة فقط دون وراثة أي بيانات
    if (targetPageId) {
        if (userAutoReply.pages && userAutoReply.pages[targetPageId]) {
            config = userAutoReply.pages[targetPageId];
        }
        // محاولة جلبها من السيرفر وسحابة Supabase لهذه الصفحة حصراً
        if (!config) {
            try {
                const uId = currentAuthUser ? currentAuthUser.id : '';
                const url = `/api/autoreply/config?pageId=${encodeURIComponent(targetPageId)}&userId=${encodeURIComponent(uId)}`;
                const res = await fetch(url);
                const data = await res.json();
                if (data.success && data.config && data.config.pageId === targetPageId && (data.config.projectName || data.config.niche || (data.config.services && data.config.services.length))) {
                    config = data.config;
                }
            } catch (e) {
                console.error('Error loading config from server for page:', e);
            }
        }
    } else {
        // 2. ثانياً: الإعدادات العامة (Global) فقط وفقط إذا اختار المستخدم خيار "الإعدادات العامة الافتراضية" صراحة
        if (userAutoReply.global && (userAutoReply.global.projectName || userAutoReply.global.niche || (userAutoReply.global.services && userAutoReply.global.services.length))) {
            config = userAutoReply.global;
        } else {
            try {
                const uId = currentAuthUser ? currentAuthUser.id : '';
                const url = `/api/autoreply/config?userId=${encodeURIComponent(uId)}`;
                const res = await fetch(url);
                const data = await res.json();
                if (data.success && data.config && !data.config.pageId) {
                    config = data.config;
                }
            } catch (e) {
                console.error('Error loading global config from server:', e);
            }
        }
    }

    // 5. نموذج نظيف وخاص بالمستخدم الجديد إذا لم تكن هناك أي إعدادات سابقة نهائياً
    if (!config) {
        config = {
            enabled: true,
            pageId: targetPageId || '',
            projectName: '',
            niche: '',
            services: [],
            phones: [],
            email: currentAuthUser ? currentAuthUser.email : '',
            socialLinks: [],
            customPrompt: '',
            targetAllPosts: true,
            targetPostIds: [],
            groqApiKey: userConfig.groqApiKey || '',
            likeComment: true,
            replyComment: true,
            sendDm: true,
            hideComments: false
        };
    }

    // تعبئة الحقول الأساسية
    if (autoReplyMasterToggle) autoReplyMasterToggle.checked = config.enabled !== false;
    updateMasterToggleLabel();

    if (arProjectName) arProjectName.value = config.projectName || '';
    if (arNiche) arNiche.value = config.niche || '';
    if (arEmailInput) arEmailInput.value = config.email || '';
    if (arCustomSystemPrompt) arCustomSystemPrompt.value = config.customPrompt || '';
    if (arFixedCommentReply) arFixedCommentReply.value = config.fixedCommentReply || '';
    if (arFixedCommentAllComments) arFixedCommentAllComments.checked = config.fixedCommentAllComments === true;
    if (arFixedDmMessage) arFixedDmMessage.value = config.fixedDmMessage || '';
    if (arFixedDmAllComments) arFixedDmAllComments.checked = config.fixedDmAllComments === true;
    if (arGroqApiKey) arGroqApiKey.value = config.groqApiKey || userConfig.groqApiKey || '';

    // تعبئة خانتي الاتصال والواتساب المخصصتين
    if (arCallPhoneInput) {
        arCallPhoneInput.value = config.callPhone || '';
        if (!arCallPhoneInput.value && Array.isArray(config.phones)) {
            const foundCall = config.phones.find(p => !String(p).includes('wa.me') && !String(p).toLowerCase().includes('whatsapp'));
            if (foundCall) arCallPhoneInput.value = foundCall;
        }
    }

    if (arWhatsappPhoneInput) {
        arWhatsappPhoneInput.value = config.whatsapp || config.whatsappPhone || '';
        if (!arWhatsappPhoneInput.value && Array.isArray(config.phones)) {
            const foundWa = config.phones.find(p => String(p).includes('wa.me') || String(p).toLowerCase().includes('whatsapp'));
            if (foundWa) arWhatsappPhoneInput.value = foundWa;
        }
        if (waAutoConvertHint) {
            const val = arWhatsappPhoneInput.value.trim();
            if (val) {
                const converted = formatWhatsAppLink(val);
                waAutoConvertHint.innerHTML = `✨ سيُرسل للعميل كرابط مباشر: <strong style="color: #38bdf8; direction: ltr; display: inline-block;">${escapeHtml(converted)}</strong>`;
            } else {
                waAutoConvertHint.innerHTML = '⚡ اكتب الرقم عادي وسيتحول تلقائياً لرابط مباشر (https://wa.me/20...) يفتح محادثة بنقرة واحدة';
            }
        }
    }

    // تعبئة المكررات
    renderServicesList(config.services || []);
    renderPhonesList(config.phones || []);
    renderSocialLinks(config.socialLinks || []);

    // نطاق المنشورات
    currentSelectedTargetPostIds = new Set(Array.isArray(config.targetPostIds) ? config.targetPostIds : []);
    const isAll = config.targetAllPosts !== false;
    if (radioTargetAll) radioTargetAll.checked = isAll;
    if (radioTargetSpecific) radioTargetSpecific.checked = !isAll;
    if (targetPostsWrapper) targetPostsWrapper.style.display = isAll ? 'none' : 'block';

    if (!isAll) {
        loadPagePostsUI(targetPageId);
    }

    // خيارات التفاعل
    if (checkLikeComment) checkLikeComment.checked = config.likeComment !== false;
    if (checkReplyComment) checkReplyComment.checked = config.replyComment !== false;
    if (checkSendDm) checkSendDm.checked = config.sendDm !== false;
    if (checkHideComment) checkHideComment.checked = config.hideComments === true;
}

function updateMasterToggleLabel() {
    if (!toggleMasterText || !autoReplyMasterToggle) return;
    if (autoReplyMasterToggle.checked) {
        toggleMasterText.innerHTML = 'الحالة: <strong style="color: #10b981;">مفعّل وجاهز 🟢</strong>';
    } else {
        toggleMasterText.innerHTML = 'الحالة: <strong style="color: #94a3b8;">متوقف مؤقتاً ⚪</strong>';
    }
}

async function saveAutoReplyConfigUI() {
    const targetPageId = arTargetPageSelector ? arTargetPageSelector.value : '';
    const isTargetAll = radioTargetAll ? radioTargetAll.checked : true;

    const callPhone = arCallPhoneInput ? arCallPhoneInput.value.trim() : '';
    const rawWa = arWhatsappPhoneInput ? arWhatsappPhoneInput.value.trim() : '';
    const whatsapp = formatWhatsAppLink(rawWa);

    const config = {
        enabled: autoReplyMasterToggle ? autoReplyMasterToggle.checked : true,
        pageId: targetPageId,
        userId: currentAuthUser ? currentAuthUser.id : null,
        projectName: arProjectName ? arProjectName.value.trim() : '',
        niche: arNiche ? arNiche.value.trim() : '',
        services: collectServicesData(),
        callPhone: callPhone,
        whatsapp: whatsapp,
        phones: collectPhonesData(),
        email: arEmailInput ? arEmailInput.value.trim() : '',
        socialLinks: collectSocialData(),
        customPrompt: arCustomSystemPrompt ? arCustomSystemPrompt.value.trim() : '',
        fixedCommentReply: arFixedCommentReply ? arFixedCommentReply.value.trim() : '',
        fixedCommentAllComments: arFixedCommentAllComments ? arFixedCommentAllComments.checked : false,
        fixedDmMessage: arFixedDmMessage ? arFixedDmMessage.value.trim() : '',
        fixedDmAllComments: arFixedDmAllComments ? arFixedDmAllComments.checked : false,
        targetAllPosts: isTargetAll,
        targetPostIds: Array.from(currentSelectedTargetPostIds),
        groqApiKey: arGroqApiKey ? arGroqApiKey.value.trim() : (userConfig.groqApiKey || ''),
        likeComment: checkLikeComment ? checkLikeComment.checked : true,
        replyComment: checkReplyComment ? checkReplyComment.checked : true,
        sendDm: checkSendDm ? checkSendDm.checked : true,
        hideComments: checkHideComment ? checkHideComment.checked : false
    };

    if (btnSaveAutoReplyConfig) {
        btnSaveAutoReplyConfig.disabled = true;
        btnSaveAutoReplyConfig.innerHTML = '<span>⏳ جاري الحفظ والتثبيت...</span>';
    }

    try {
        const res = await fetch('/api/autoreply/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(config)
        });
        const data = await res.json();
        if (data.success) {
            // حفظ إعدادات الرد التلقائي في حساب المستخدم في Supabase و localStorage
            let userAutoReply = userConfig.autoReplyConfig || {};
            // نبدأ من أحدث نسخة محفوظة، عشان مانرجّعش إعدادات اتغيرت من قسم تاني (زي جروبات النشر)
            let freshLoaded = false;
            if (currentAuthUser && supabaseClient) {
                try {
                    const { data: freshRow, error: freshErr } = await supabaseClient.from('user_profiles')
                        .select('auto_reply_config').eq('id', currentAuthUser.id).maybeSingle();
                    if (!freshErr && freshRow && freshRow.auto_reply_config) {
                        userAutoReply = freshRow.auto_reply_config;
                        freshLoaded = true;
                    }
                } catch (e) {}
            }
            if (typeof userAutoReply !== 'object' || !userAutoReply) userAutoReply = {};

            if (targetPageId) {
                if (!userAutoReply.pages) userAutoReply.pages = {};
                userAutoReply.pages[targetPageId] = config;
            } else {
                userAutoReply.global = config;
            }

            // عزل تام لكل صفحة: لا يتم تعديل أو دمج بيانات الصفحة المحددة في global حتى لا ترث الصفحات الأخرى بياناتها نهائياً

            // الحفاظ على بيانات Cloudinary داخل auto_reply_config
            if (userConfig.cloudinary && userConfig.cloudinary.cloudName) {
                userAutoReply.cloudinary = userConfig.cloudinary;
            }
            userConfig.autoReplyConfig = userAutoReply;
            userConfig.groqApiKey = config.groqApiKey || userConfig.groqApiKey || '';

            if (currentAuthUser && supabaseClient) {
                if (freshLoaded) try {
                    const { error: dbErr } = await supabaseClient.from('user_profiles').update({
                        auto_reply_config: userAutoReply,
                        groq_api_key: userConfig.groqApiKey,
                        updated_at: new Date().toISOString()
                    }).eq('id', currentAuthUser.id);
                    if (dbErr) console.warn('Supabase client update warning:', dbErr.message);
                } catch (e) {
                    console.warn('Supabase update exception:', e);
                }
                localStorage.setItem('socialflow_user_' + currentAuthUser.id, JSON.stringify(userConfig));
            }

            showSaveConfigStatus('✓ تم حفظ وتثبيت قاعدة المعرفة والإعدادات والبرومبت بنجاح لهذا المشروع!', 'success');
        } else {
            showSaveConfigStatus('❌ تعذر الحفظ: ' + (data.message || ''), 'error');
        }
    } catch (err) {
        console.error('Error saving config:', err);
        showSaveConfigStatus('❌ تعذر الاتصال بالخادم لحفظ الإعدادات', 'error');
    } finally {
        if (btnSaveAutoReplyConfig) {
            btnSaveAutoReplyConfig.disabled = false;
            btnSaveAutoReplyConfig.innerHTML = '<span>💾 حفظ قاعدة المعرفة والبرومبت لهذا المشروع</span>';
        }
    }
}

function showSaveConfigStatus(msg, type) {
    if (!saveConfigStatus) return;
    saveConfigStatus.textContent = msg;
    saveConfigStatus.style.display = 'inline-block';
    saveConfigStatus.style.color = type === 'success' ? '#10b981' : '#ef4444';
    setTimeout(() => {
        saveConfigStatus.style.display = 'none';
    }, 4500);
}

// ----------------------------------------------------
// 8. استوديو تجربة ومحاكاة الرد الفوري (Live Simulator)
// ----------------------------------------------------
async function runAutoReplySimulation() {
    const postCaption = simPostCaption ? simPostCaption.value.trim() : '';
    const comment = simComment ? simComment.value.trim() : '';

    if (!comment) {
        alert('يرجى كتابة تعليق تجريبي في خانة "تعليق العميل" لتجربة رد الذكاء الاصطناعي عليه.');
        if (simComment) simComment.focus();
        return;
    }

    const currentConfig = {
        projectName: arProjectName ? arProjectName.value.trim() : '',
        niche: arNiche ? arNiche.value.trim() : '',
        services: collectServicesData(),
        phones: collectPhonesData(),
        email: arEmailInput ? arEmailInput.value.trim() : '',
        socialLinks: collectSocialData(),
        customPrompt: arCustomSystemPrompt ? arCustomSystemPrompt.value.trim() : '',
        fixedCommentReply: arFixedCommentReply ? arFixedCommentReply.value.trim() : '',
        fixedCommentAllComments: arFixedCommentAllComments ? arFixedCommentAllComments.checked : false,
        fixedDmMessage: arFixedDmMessage ? arFixedDmMessage.value.trim() : '',
        fixedDmAllComments: arFixedDmAllComments ? arFixedDmAllComments.checked : false,
        groqApiKey: arGroqApiKey ? arGroqApiKey.value.trim() : (userConfig.groqApiKey || ''),
        likeComment: checkLikeComment ? checkLikeComment.checked : true,
        replyComment: checkReplyComment ? checkReplyComment.checked : true,
        sendDm: checkSendDm ? checkSendDm.checked : true
    };

    if (!currentConfig.groqApiKey) {
        alert('⚠️ يرجى إدخال مفتاح Groq API الخاص بك أولاً في الحقل المخصص لتجربة المحاكاة.');
        if (arGroqApiKey) arGroqApiKey.focus();
        return;
    }

    if (btnRunSimulation) {
        btnRunSimulation.disabled = true;
        btnRunSimulation.innerHTML = '<span class="spinner-small"></span> <span>جاري التوليد...</span>';
    }

    const senderName = simSenderName && simSenderName.value.trim() ? simSenderName.value.trim() : 'أحمد علي';

    try {
        const res = await fetch('/api/autoreply/test-simulate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                postCaption,
                commentText: comment,
                config: currentConfig,
                senderName: senderName
            })
        });

        const data = await res.json();
        if (data.success) {
            if (simPublicReplyOutput) {
                simPublicReplyOutput.innerHTML = `
                    <div style="margin-bottom: 6px;">
                        <span style="color: #ef4444; font-weight: 700; margin-left: 6px;">❤️ تم الإعجاب بالتعليق أولاً</span>
                        <span style="color: var(--text-secondary); font-size: 11px;">(Auto-Like)</span>
                    </div>
                    <div>${escapeHtml(data.publicReply)}</div>
                `;
            }

            if (simPrivateMsgOutput) {
                simPrivateMsgOutput.textContent = data.privateMessage;
            }

            if (simResultsContainer) {
                simResultsContainer.style.display = 'flex';
                simResultsContainer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        } else {
            alert('تعذر تجربة الرد: ' + (data.message || 'خطأ غير معروف'));
        }
    } catch (err) {
        console.error('Error running simulation:', err);
        alert('تعذر الاتصال بالخادم لتجربة الرد: ' + err.message);
    } finally {
        if (btnRunSimulation) {
            btnRunSimulation.disabled = false;
            btnRunSimulation.innerHTML = '<span class="btn-icon">⚡</span><span>تجربة الرد الذكي باسم وسؤال العميل</span>';
        }
    }
}

// ----------------------------------------------------
// 9. جلب وعرض سجل النشاط والردود الحية (Live Logs)
// ----------------------------------------------------
async function loadAutoReplyLogsUI() {
    if (!activityLogsList) return;

    try {
        const res = await fetch('/api/autoreply/logs');
        const data = await res.json();
        const logs = data.logs || [];

        if (logs.length === 0) {
            activityLogsList.innerHTML = `
                <div class="empty-logs">
                    <span>لا توجد تعليقات جديدة حتى الآن. النظام بانتظار أحداث الويبهوك من فيسبوك وانستجرام!</span>
                </div>
            `;
            return;
        }

        activityLogsList.innerHTML = logs.map(entry => {
            const timeStr = new Date(entry.timestamp).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
            const isFb = entry.platform === 'facebook';
            const platformTag = isFb ? '<span class="log-platform-tag facebook">فيسبوك</span>' : '<span class="log-platform-tag instagram">انستجرام</span>';

            const actionsPills = (entry.actions || []).map(a => {
                if (a === 'like') return '<span>❤️ إعجاب</span>';
                if (a === 'reply') return '<span>💬 رد بالبوست</span>';
                if (a === 'dm') return '<span>📩 رسالة خاصة</span>';
                return '';
            }).join(' ');

            return `
                <div class="log-entry-card">
                    <div class="log-entry-top">
                        <div style="display: flex; align-items: center; gap: 6px;">
                            ${platformTag}
                            <span class="log-comment-text">${escapeHtml(entry.senderName || 'عميل')}: "${escapeHtml(entry.commentText)}"</span>
                        </div>
                        <span class="log-time">${timeStr}</span>
                    </div>
                    <div style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">
                        📌 سياق كابشن البوست: <em>${escapeHtml(entry.postCaption || 'بدون كابشن')}</em>
                    </div>
                    <div class="log-actions-taken">
                        ${actionsPills}
                    </div>
                </div>
            `;
        }).join('');
    } catch (err) {
        console.error('Error loading logs:', err);
    }
}

// ----------------------------------------------------
// 10. ربط أحداث واجهة الرد التلقائي
// ----------------------------------------------------
if (autoReplyMasterToggle) {
    autoReplyMasterToggle.addEventListener('change', () => {
        updateMasterToggleLabel();
        saveAutoReplyConfigUI();
    });
}

if (arTargetPageSelector) {
    arTargetPageSelector.addEventListener('change', () => {
        loadAutoReplyConfigUI(arTargetPageSelector.value);
    });
}

if (btnAddServiceRow) {
    btnAddServiceRow.addEventListener('click', () => addServiceRow());
}

if (btnAddPhoneRow) {
    btnAddPhoneRow.addEventListener('click', () => addPhoneRow());
}

if (btnAddSocialRow) {
    btnAddSocialRow.addEventListener('click', () => addSocialRow());
}

if (arWhatsappPhoneInput && waAutoConvertHint) {
    arWhatsappPhoneInput.addEventListener('input', () => {
        const val = arWhatsappPhoneInput.value.trim();
        if (!val) {
            waAutoConvertHint.innerHTML = '⚡ اكتب الرقم عادي وسيتحول تلقائياً لرابط مباشر (https://wa.me/20...) يفتح محادثة بنقرة واحدة';
        } else {
            const converted = formatWhatsAppLink(val);
            waAutoConvertHint.innerHTML = `✨ سيُرسل للعميل كرابط مباشر: <strong style="color: #38bdf8; direction: ltr; display: inline-block;">${escapeHtml(converted)}</strong>`;
        }
    });
}

if (radioTargetAll) {
    radioTargetAll.addEventListener('change', () => {
        if (targetPostsWrapper) targetPostsWrapper.style.display = 'none';
    });
}

if (radioTargetSpecific) {
    radioTargetSpecific.addEventListener('change', () => {
        if (targetPostsWrapper) {
            targetPostsWrapper.style.display = 'block';
            loadPagePostsUI(arTargetPageSelector ? arTargetPageSelector.value : '');
        }
    });
}

if (btnRefreshPagePosts) {
    btnRefreshPagePosts.addEventListener('click', () => {
        loadPagePostsUI(arTargetPageSelector ? arTargetPageSelector.value : '');
    });
}

if (btnStartDeepCrawl) {
    btnStartDeepCrawl.addEventListener('click', startDeepCrawl);
}

if (btnGenerateCustomPrompt) {
    btnGenerateCustomPrompt.addEventListener('click', generateCustomPromptUI);
}

if (btnSaveAutoReplyConfig) {
    btnSaveAutoReplyConfig.addEventListener('click', saveAutoReplyConfigUI);
}

if (btnRunSimulation) {
    btnRunSimulation.addEventListener('click', runAutoReplySimulation);
}

if (btnRefreshLogs) {
    btnRefreshLogs.addEventListener('click', loadAutoReplyLogsUI);
}

// نافذة شرح مفتاح Groq والتحقق من الصلاحية
if (btnOpenGroqHelpModal && groqHelpModal) {
    btnOpenGroqHelpModal.addEventListener('click', () => {
        groqHelpModal.style.display = 'flex';
    });
}

if (btnCloseGroqHelpModal && groqHelpModal) {
    btnCloseGroqHelpModal.addEventListener('click', () => {
        groqHelpModal.style.display = 'none';
    });
}

if (btnCloseGroqHelpModalBtn && groqHelpModal) {
    btnCloseGroqHelpModalBtn.addEventListener('click', () => {
        groqHelpModal.style.display = 'none';
    });
}

if (btnToggleGroqVisibility && arGroqApiKey) {
    btnToggleGroqVisibility.addEventListener('click', () => {
        if (arGroqApiKey.type === 'password') {
            arGroqApiKey.type = 'text';
            btnToggleGroqVisibility.textContent = '🔒';
        } else {
            arGroqApiKey.type = 'password';
            btnToggleGroqVisibility.textContent = '👁️';
        }
    });
}

if (btnVerifyGroqKey && arGroqApiKey) {
    btnVerifyGroqKey.addEventListener('click', async () => {
        const key = arGroqApiKey.value.trim();
        if (!key) {
            if (groqKeyStatusMsg) {
                groqKeyStatusMsg.innerHTML = '<span style="color: #ef4444;">⚠️ يرجى لصق المفتاح أولاً للتحقق منه</span>';
            }
            return;
        }

        btnVerifyGroqKey.disabled = true;
        btnVerifyGroqKey.textContent = '⏳ جاري الفحص...';
        if (groqKeyStatusMsg) groqKeyStatusMsg.textContent = '';

        try {
            const res = await fetch('/api/autoreply/verify-groq-key', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ apiKey: key })
            });
            const data = await res.json();
            if (data.success) {
                if (groqKeyStatusMsg) {
                    groqKeyStatusMsg.innerHTML = '<span style="color: #10b981; font-weight: bold;">✓ مفتاح Groq صالح ويعمل بنجاح! 🟢</span>';
                }
            } else {
                if (groqKeyStatusMsg) {
                    groqKeyStatusMsg.innerHTML = `<span style="color: #ef4444;">❌ ${escapeHtml(data.message || 'المفتاح غير صالح')}</span>`;
                }
            }
        } catch (e) {
            if (groqKeyStatusMsg) {
                groqKeyStatusMsg.innerHTML = `<span style="color: #ef4444;">❌ فشل الاتصال: ${escapeHtml(e.message)}</span>`;
            }
        } finally {
            btnVerifyGroqKey.disabled = false;
            btnVerifyGroqKey.textContent = '⚡ تحقق';
        }
    });
}

// التهيئة المبدئية لحالة فارغة حتى اكتمال تسجيل الدخول
populateActiveAccounts();

// إدارة تفعيل وإظهار خيارات النشر (بوست / ستوري) للمنصات
['facebook', 'instagram'].forEach(plat => {
    const chipInput = document.getElementById(`plat-${plat}`);
    const row = document.getElementById(`placements-${plat}`);
    if (chipInput && row) {
        chipInput.addEventListener('change', () => {
            row.style.display = chipInput.checked ? 'flex' : 'none';
        });
    }

    const prefix = plat === 'facebook' ? 'fb' : 'ig';
    const feedOpt = document.getElementById(`${prefix}-opt-feed`);
    const storyOpt = document.getElementById(`${prefix}-opt-story`);
    
    // ضمان بقاء خيار واحد على الأقل محدد (بوست أو ستوري) عند تحديد المنصة
    [feedOpt, storyOpt].forEach(opt => {
        if (!opt) return;
        opt.addEventListener('change', () => {
            if (!feedOpt.checked && !storyOpt.checked) {
                opt.checked = true;
            }
        });
    });
});

// ═══════════════════════════════════════════════════════════════
// إدارة تسجيل الدخول والخروج وبوابة الحماية مع Supabase (Google Auth Gate)
// ═══════════════════════════════════════════════════════════════
async function initSupabaseAuth() {
    const authGateScreen = document.getElementById('authGateScreen');
    const appDashboard = document.getElementById('appDashboard');
    const gateLoadingIndicator = document.getElementById('gateLoadingIndicator');
    const gateActionArea = document.getElementById('gateActionArea');
    const btnGateGoogleLogin = document.getElementById('btnGateGoogleLogin');

    const loadingState = document.getElementById('authLoadingState');
    const loggedOutState = document.getElementById('loggedOutState');
    const loggedInState = document.getElementById('loggedInState');
    const userAvatarImg = document.getElementById('userAvatarImg');
    const userDisplayName = document.getElementById('userDisplayName');
    const userEmailText = document.getElementById('userEmailText');
    const btnGoogleLogin = document.getElementById('btnGoogleLogin');
    const btnLogout = document.getElementById('btnLogout');

    async function triggerGoogleLogin(btn) {
        if (!supabaseClient) {
            alert('خدمة المصادقة قيد التحميل، يرجى المحاولة بعد قليل.');
            return;
        }
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="auth-spinner"></span> جاري التحويل إلى Google...';
        }
        try {
            const { error } = await supabaseClient.auth.signInWithOAuth({
                provider: 'google',
                options: {
                    redirectTo: window.location.origin
                }
            });
            if (error) throw error;
        } catch (err) {
            alert('فشل تسجيل الدخول عبر Google: ' + err.message);
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `
                    <svg class="google-icon" viewBox="0 0 24 24" width="22" height="22">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                    </svg>
                    <span>تسجيل الدخول باستخدام Google (Gmail)</span>
                `;
            }
        }
    }

    if (btnGateGoogleLogin) {
        btnGateGoogleLogin.addEventListener('click', () => triggerGoogleLogin(btnGateGoogleLogin));
    }

    if (btnGoogleLogin) {
        btnGoogleLogin.addEventListener('click', () => triggerGoogleLogin(btnGoogleLogin));
    }

    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            if (!supabaseClient) return;
            if (confirm('هل ترغب بتسجيل الخروج من حسابك؟')) {
                // مسح كل التخزين المؤقت والمحلي لمنع أي تداخل بين الحسابات
                localStorage.clear();
                sessionStorage.clear();
                await supabaseClient.auth.signOut();
                window.location.reload();
            }
        });
    }

    if (!supabaseClient) {
        if (loadingState) loadingState.style.display = 'none';
        if (loggedOutState) loggedOutState.style.display = 'flex';
        if (gateLoadingIndicator) gateLoadingIndicator.style.display = 'none';
        if (gateActionArea) gateActionArea.style.display = 'block';
        return;
    }

    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        await renderUserState(session?.user);

        supabaseClient.auth.onAuthStateChange(async (event, session) => {
            await renderUserState(session?.user);
        });
    } catch (e) {
        console.error('Auth error:', e);
        await renderUserState(null);
    }

    async function renderUserState(user) {
        if (loadingState) loadingState.style.display = 'none';

        if (user) {
            currentAuthUser = user;
            applyOwnerPlatforms();
            watchLocalAccounts();

            // إزالة أي مفتاح عام قديم كان مشتركاً بين الحسابات
            localStorage.removeItem('socialflow_user_config');

            // إخفاء شاشة تسجيل الدخول وإظهار لوحة التحكم بالكامل للمستخدم المسجل
            if (authGateScreen) authGateScreen.style.display = 'none';
            if (appDashboard) appDashboard.style.display = 'block';

            if (loggedOutState) loggedOutState.style.display = 'none';
            if (loggedInState) loggedInState.style.display = 'flex';

            const meta = user.user_metadata || {};
            const name = meta.full_name || meta.name || user.email.split('@')[0];
            const avatar = meta.avatar_url || meta.picture || 'logo.png';

            if (userDisplayName) userDisplayName.textContent = name;
            if (userEmailText) userEmailText.textContent = user.email;
            if (userAvatarImg) userAvatarImg.src = avatar;

            // 1. فحص حالة الحساب والاشتراك من السيرفر
            try {
                const statusRes = await fetch(`/api/user/account-status?userId=${encodeURIComponent(user.id)}`);
                const statusData = await statusRes.json();

                if (statusData.success) {
                    const blockingOverlay = document.getElementById('blockingAccountOverlay');
                    const blockingIcon = document.getElementById('blockingIcon');
                    const blockingTitle = document.getElementById('blockingTitle');
                    const blockingMessage = document.getElementById('blockingMessage');

                    if (statusData.isSuperAdmin) {
                        // إظهار زر لوحة الإدارة للمدير الأساسي فقط
                        if (tabBtnAdmin) tabBtnAdmin.style.display = 'inline-flex';
                        if (blockingOverlay) blockingOverlay.style.display = 'none';
                        renderSubscriptionBadgeInHeader({ period: 'lifetime', is_super_admin: true });
                    } else {
                        // إخفاء زر الإدارة عن أي عميل آخر
                        if (tabBtnAdmin) tabBtnAdmin.style.display = 'none';

                        if (statusData.status === 'pending') {
                            if (blockingOverlay) {
                                if (blockingIcon) blockingIcon.textContent = '⏳';
                                if (blockingTitle) blockingTitle.textContent = 'حسابك قيد المراجعة والاعتماد';
                                if (blockingMessage) {
                                    blockingMessage.innerHTML = `مرحباً بك في منصة <b>SocialFlow</b> (شركة رسلان للتسويق).<br>حسابك (${escapeHtml(user.email)}) مسجل بنجاح وهو حالياً قيد المراجعة والاعتماد من قِبل إدارة المنصة لتفعيله وتحديد باقة اشتراكك.`;
                                }
                                blockingOverlay.style.display = 'flex';
                            }
                            return; // قفل الموقع للعميل المعلق لحين تفعيله من الإدارة
                        } else if (statusData.status === 'suspended') {
                            if (blockingOverlay) {
                                if (blockingIcon) blockingIcon.textContent = '⛔';
                                if (blockingTitle) blockingTitle.textContent = 'تم إيقاف هذا الحساب';
                                if (blockingMessage) {
                                    blockingMessage.innerHTML = `تم إيقاف حسابك من قِبل إدارة المنصة. للتفاصيل أو إعادة التفعيل يرجى التواصل مع الإدارة عبر واتساب.`;
                                }
                                blockingOverlay.style.display = 'flex';
                            }
                            return;
                        } else if (statusData.status === 'expired') {
                            if (blockingOverlay) {
                                if (blockingIcon) blockingIcon.textContent = '⏰';
                                if (blockingTitle) blockingTitle.textContent = 'انتهت فترة اشتراكك في المنصة';
                                if (blockingMessage) {
                                    blockingMessage.innerHTML = `انتهت فترة اشتراكك المحددة في المنصة. يرجى التواصل مع إدارة شركة رسلان للتسويق لتجديد الباقة ومتابعة النشر الآلي.`;
                                }
                                blockingOverlay.style.display = 'flex';
                            }
                            return;
                        } else {
                            if (blockingOverlay) blockingOverlay.style.display = 'none';
                            renderSubscriptionBadgeInHeader(statusData.subscription);

                            // إذا كانت المفاتيح ناقصة للعميل المفعل، نفتح معالج التهيئة الأولي
                            if (statusData.needs_onboarding) {
                                setTimeout(openOnboardingWizardModal, 600);
                            }
                        }
                    }
                }
            } catch (err) {
                console.warn('Error checking account status:', err);
            }

            // جلب بيانات وصفحات وإعدادات هذا الجيميل حصرياً من سحابة Supabase
            await loadUserSettings();
            populateActiveAccounts();
            const pageToLoad = (arTargetPageSelector && arTargetPageSelector.value) ? arTargetPageSelector.value : (currentAccounts.length > 0 ? currentAccounts[0].id : '');
            if (arTargetPageSelector && pageToLoad) arTargetPageSelector.value = pageToLoad;
            await loadAutoReplyConfigUI(pageToLoad);
            await loadScheduledPosts();
            await loadTelegramConfigUI();
            await initClientAgentSync();
            await loadTargetGroupsUI();
        } else {
            currentAuthUser = null;
            userConfig = { pages: [], selectedPageIds: [], metaToken: '', cloudinary: {} };
            currentAccounts = [];
            cachedScheduledPosts = [];

            // تفريغ القوائم والواجهة بالكامل
            populateActiveAccounts();

            // إخفاء لوحة التحكم وقفل المنصة خلف شاشة تسجيل الدخول
            if (appDashboard) appDashboard.style.display = 'none';
            if (authGateScreen) authGateScreen.style.display = 'flex';
            if (gateLoadingIndicator) gateLoadingIndicator.style.display = 'none';
            if (gateActionArea) gateActionArea.style.display = 'block';

            if (loggedInState) loggedInState.style.display = 'none';
            if (loggedOutState) loggedOutState.style.display = 'flex';
        }
    }
}

// تشغيل نظام المصادقة
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSupabaseAuth);
} else {
    initSupabaseAuth();
}

// ========================================================
// نظام بوت التيليجرام وصياد الجروبات بالـ AI (Telegram Bot & Groups Hunter)
// ========================================================

// عناصر التحكم الرئيسية
const tgBotEnabled = document.getElementById('tgBotEnabled');
const tgEnabledStatusText = document.getElementById('tgEnabledStatusText');
const tgBotToken = document.getElementById('tgBotToken');
const btnToggleTgToken = document.getElementById('btnToggleTgToken');
const tgChatId = document.getElementById('tgChatId');
const btnTestTelegram = document.getElementById('btnTestTelegram');
const btnSaveTelegramConfig = document.getElementById('btnSaveTelegramConfig');
const tgStatusFeedback = document.getElementById('tgStatusFeedback');
const tgLiveStatusIndicator = document.getElementById('tgLiveStatusIndicator');
const tgStatusText = document.getElementById('tgStatusText');

const tgNicheInput = document.getElementById('tgNicheInput');
const btnAiDiscoverGroups = document.getElementById('btnAiDiscoverGroups');
const keywordsCloudContainer = document.getElementById('keywordsCloudContainer');
const candidateGroupsGrid = document.getElementById('candidateGroupsGrid');
const btnAdoptCandidates = document.getElementById('btnAdoptCandidates');
const aiHooksContainer = document.getElementById('aiHooksContainer');

const groupsTableBody = document.getElementById('groupsTableBody');
const targetPoolCountBadge = document.getElementById('targetPoolCountBadge');
const btnAddGroupRow = document.getElementById('btnAddGroupRow');
const btnSaveGroupsPool = document.getElementById('btnSaveGroupsPool');
const groupsStatusFeedback = document.getElementById('groupsStatusFeedback');

// ذاكرة الجروبات المقترحة مؤقتاً
let latestAiCandidates = [];

// 1. تبديل إظهار / إخفاء توكن التيليجرام
if (btnToggleTgToken && tgBotToken) {
    btnToggleTgToken.addEventListener('click', () => {
        if (tgBotToken.type === 'password') {
            tgBotToken.type = 'text';
            btnToggleTgToken.textContent = '🔒';
        } else {
            tgBotToken.type = 'password';
            btnToggleTgToken.textContent = '👁️';
        }
    });
}

// 2. تحديث نص السويتش
if (tgBotEnabled && tgEnabledStatusText) {
    tgBotEnabled.addEventListener('change', () => {
        tgEnabledStatusText.textContent = tgBotEnabled.checked ? 'مفعّل' : 'معطّل';
    });
}

// 3. جلب إعدادات التيليجرام من الخادم
async function loadTelegramConfigUI() {
    try {
        const userId = currentAuthUser ? currentAuthUser.id : '';
        const res = await fetch(`/api/telegram/config?userId=${encodeURIComponent(userId)}`);
        const data = await res.json();

        if (data.success && data.telegram) {
            const cfg = data.telegram;
            if (tgBotToken) tgBotToken.value = cfg.botToken || '';
            if (tgChatId) tgChatId.value = cfg.chatId || '';
            if (tgBotEnabled) {
                tgBotEnabled.checked = cfg.enabled !== false;
                if (tgEnabledStatusText) tgEnabledStatusText.textContent = tgBotEnabled.checked ? 'مفعّل' : 'معطّل';
            }

            const tgBotHint = document.getElementById('tgBotHint');
            if (tgBotHint) {
                if (cfg.botToken && cfg.chatId) {
                    tgBotHint.innerHTML = '✅ تم ربط بوت التيليجرام بنجاح بحسابك.';
                } else {
                    tgBotHint.innerHTML = 'احصل على التوكن المجاني من BotFather في 30 ثانية لتلقي الإشعارات الفورية على هاتفك.';
                }
            }

            const isReady = Boolean(cfg.botToken && cfg.chatId && cfg.enabled !== false);
            updateTgStatusIndicator(isReady);
        }
    } catch (err) {
        console.warn('Error loading telegram config:', err);
    }
}

function updateTgStatusIndicator(isActive) {
    if (!tgLiveStatusIndicator || !tgStatusText) return;
    if (isActive) {
        tgLiveStatusIndicator.className = 'tg-status-indicator active';
        tgStatusText.textContent = 'البوت نشط وجاهز للإشعارات ✅';
    } else {
        tgLiveStatusIndicator.className = 'tg-status-indicator';
        tgStatusText.textContent = 'البوت غير مفعل أو بحاجة للتهيئة ⚠️';
    }
}

// 4. حفظ إعدادات التيليجرام
async function saveTelegramConfigUI() {
    if (!btnSaveTelegramConfig) return;
    if (btnSaveTelegramConfig.dataset.loading === 'true') return;

    try {
        btnSaveTelegramConfig.dataset.loading = 'true';
        btnSaveTelegramConfig.disabled = true;
        btnSaveTelegramConfig.innerHTML = '<span>⏳ جاري الحفظ...</span>';

        const userId = currentAuthUser ? currentAuthUser.id : '';
        const botToken = tgBotToken ? tgBotToken.value.trim() : '';
        const chatId = tgChatId ? tgChatId.value.trim() : '';
        const enabled = tgBotEnabled ? tgBotEnabled.checked : true;

        const res = await fetch('/api/telegram/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, botToken, chatId, enabled })
        });

        const data = await res.json();
        if (data.success) {
            showTgFeedback(tgStatusFeedback, 'تم حفظ إعدادات بوت التيليجرام في السحابة بنجاح! 🎉', 'success');
            updateTgStatusIndicator(Boolean(botToken && chatId && enabled));
        } else {
            showTgFeedback(tgStatusFeedback, data.message || 'حدث خطأ أثناء حفظ إعدادات التيليجرام.', 'error');
        }
    } catch (err) {
        showTgFeedback(tgStatusFeedback, 'تعذر الاتصال بالخادم لحفظ الإعدادات: ' + err.message, 'error');
    } finally {
        btnSaveTelegramConfig.disabled = false;
        btnSaveTelegramConfig.dataset.loading = 'false';
        btnSaveTelegramConfig.innerHTML = '<span>💾 حفظ إعدادات التيليجرام</span>';
    }
}

if (btnSaveTelegramConfig) {
    btnSaveTelegramConfig.addEventListener('click', saveTelegramConfigUI);
}

// 5. اختبار اتصال بوت التيليجرام الفوري
async function testTelegramUI() {
    if (!btnTestTelegram) return;
    if (btnTestTelegram.dataset.loading === 'true') return;

    const botToken = tgBotToken ? tgBotToken.value.trim() : '';
    const chatId = tgChatId ? tgChatId.value.trim() : '';

    if (!botToken || !chatId) {
        showTgFeedback(tgStatusFeedback, 'يرجى إدخال توكن البوت ومعرف المحادثة (Chat ID) أولاً قبل الاختبار.', 'error');
        return;
    }

    try {
        btnTestTelegram.dataset.loading = 'true';
        btnTestTelegram.disabled = true;
        btnTestTelegram.innerHTML = '<span>⏳ جاري إرسال الرسالة التجريبية...</span>';

        const res = await fetch('/api/telegram/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ botToken, chatId })
        });

        const data = await res.json();
        if (data.success) {
            showTgFeedback(tgStatusFeedback, data.message || 'تم إرسال الرسالة التجريبية بنجاح! تفقد تطبيق تيليجرام على هاتفك الآن 🚀', 'success');
            updateTgStatusIndicator(true);
        } else {
            showTgFeedback(tgStatusFeedback, data.message || 'فشل إرسال الرسالة التجريبية.', 'error');
        }
    } catch (err) {
        showTgFeedback(tgStatusFeedback, 'خطأ أثناء الاتصال بالتيليجرام: ' + err.message, 'error');
    } finally {
        btnTestTelegram.disabled = false;
        btnTestTelegram.dataset.loading = 'false';
        btnTestTelegram.innerHTML = '<span>📱 اختبار البوت وإرسال رسالة تجريبية</span>';
    }
}

if (btnTestTelegram) {
    btnTestTelegram.addEventListener('click', testTelegramUI);
}

// 5.5 تجربة إشعار تدوير الجروبات الخمسة والعنوان اليومي
const btnSimulatePostNotification = document.getElementById('btnSimulatePostNotification');

async function simulatePostNotificationUI() {
    if (!btnSimulatePostNotification) return;
    if (btnSimulatePostNotification.dataset.loading === 'true') return;

    try {
        btnSimulatePostNotification.dataset.loading = 'true';
        btnSimulatePostNotification.disabled = true;
        btnSimulatePostNotification.innerHTML = '<span>⏳ جاري إرسال إشعار الـ 5 جروبات للتيليجرام...</span>';

        const userId = currentAuthUser ? currentAuthUser.id : '';
        const res = await fetch('/api/telegram/test-rotation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId })
        });

        const data = await res.json();
        if (data.success) {
            showTgFeedback(tgStatusFeedback, data.message || 'تم إرسال إشعار تدوير الـ 5 جروبات والعنوان الذكي إلى هاتفك! تفقد تيليجرام الآن 🚀', 'success');
        } else {
            showTgFeedback(tgStatusFeedback, data.message || 'تعذر إرسال إشعار التجربة.', 'error');
        }
    } catch (err) {
        showTgFeedback(tgStatusFeedback, 'خطأ أثناء الاتصال بالخادم: ' + err.message, 'error');
    } finally {
        btnSimulatePostNotification.disabled = false;
        btnSimulatePostNotification.dataset.loading = 'false';
        btnSimulatePostNotification.innerHTML = '<span>🧪 تجربة وصول إشعار النشر وتدوير الـ 5 جروبات الآن</span>';
    }
}

if (btnSimulatePostNotification) {
    btnSimulatePostNotification.addEventListener('click', simulatePostNotificationUI);
}

function showTgFeedback(el, message, type = 'success') {
    if (!el) return;
    el.textContent = message;
    el.className = `tg-status-feedback ${type}`;
    el.style.display = 'block';
    setTimeout(() => {
        el.style.display = 'none';
    }, 6000);
}

// 6. صياد الكلمات والجروبات بالذكاء الاصطناعي (AI Group Hunter)
async function aiDiscoverGroupsUI() {
    if (!btnAiDiscoverGroups) return;
    if (btnAiDiscoverGroups.dataset.loading === 'true') return;

    try {
        btnAiDiscoverGroups.dataset.loading = 'true';
        btnAiDiscoverGroups.disabled = true;
        btnAiDiscoverGroups.innerHTML = '<span class="ai-spark-icon">⏳</span><span>جاري التحليل واستخراج الجروبات...</span>';

        const niche = tgNicheInput ? tgNicheInput.value.trim() : '';
        const groqApiKey = (arGroqApiKey && arGroqApiKey.value.trim()) ? arGroqApiKey.value.trim() : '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';
        const pageName = (currentAccounts && currentAccounts.length > 0) ? currentAccounts[0].name : 'رسلان للتسويق';

        const res = await fetch('/api/groups/ai-discover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ niche, groqApiKey, pageName })
        });

        const result = await res.json();
        if (!result.success || !result.data) {
            alert(result.message || 'تعذر صيد الجروبات بالذكاء الاصطناعي. تأكد من إدخال مفتاح Groq API Key.');
            return;
        }

        const data = result.data;

        // عرض الكلمات المفتاحية
        if (keywordsCloudContainer && Array.isArray(data.keywords)) {
            keywordsCloudContainer.innerHTML = '';
            data.keywords.forEach(k => {
                const a = document.createElement('a');
                a.className = 'keyword-tag-btn';
                a.href = k.searchUrl || `https://www.facebook.com/groups/search/groups/?q=${encodeURIComponent(k.keyword)}`;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.title = 'افتح صفحة البحث في فيسبوك لهذا الجمهور';
                a.innerHTML = `<span>🔍</span><span>${escapeHtml(k.keyword)}</span><span style="font-size: 10px; opacity: 0.7;">↗</span>`;
                keywordsCloudContainer.appendChild(a);
            });
        }

        // عرض الجروبات الـ 6 المقترحة
        latestAiCandidates = Array.isArray(data.candidateGroups) ? data.candidateGroups : [];
        if (candidateGroupsGrid && latestAiCandidates.length > 0) {
            candidateGroupsGrid.innerHTML = '';
            latestAiCandidates.forEach((g, idx) => {
                const card = document.createElement('div');
                card.className = 'candidate-group-card';
                const isBackup = g.isBackup || idx >= 3;
                card.innerHTML = `
                    <div class="candidate-card-top">
                        <span class="candidate-group-name" title="${escapeHtml(g.name || '')}">👥 ${escapeHtml(g.name || 'مجموعة مقترحة')}</span>
                        <span class="candidate-badge-role ${isBackup ? 'backup' : 'primary'}">${isBackup ? 'بديل احتياطي' : 'أساسي'}</span>
                    </div>
                    <div class="candidate-card-bottom">
                        <span>📊 ${escapeHtml(g.members || '+100k عضو')}</span>
                        <a href="https://www.facebook.com/groups/search/groups/?q=${encodeURIComponent(g.name || '')}" target="_blank" rel="noopener">بحث وانضمام ↗</a>
                    </div>
                `;
                candidateGroupsGrid.appendChild(card);
            });

            if (btnAdoptCandidates) btnAdoptCandidates.style.display = 'inline-flex';
        }

        // عرض الـ Hooks
        if (aiHooksContainer && Array.isArray(data.hooks)) {
            aiHooksContainer.innerHTML = '';
            data.hooks.forEach((hook, idx) => {
                const item = document.createElement('div');
                item.className = 'hook-card-item';
                item.title = 'اضغط لنسخ هذه الصيغة';
                item.innerHTML = `
                    <span class="hook-card-text">💡 <strong>صيغة ${idx + 1}:</strong> "${escapeHtml(hook)}"</span>
                    <span class="hook-copy-badge">📋 نسخ</span>
                `;
                item.addEventListener('click', () => {
                    navigator.clipboard.writeText(hook).then(() => {
                        const badge = item.querySelector('.hook-copy-badge');
                        if (badge) {
                            badge.textContent = '✅ تم النسخ!';
                            setTimeout(() => { badge.textContent = '📋 نسخ'; }, 2000);
                        }
                    });
                });
                aiHooksContainer.appendChild(item);
            });
        }

    } catch (err) {
        alert('حدث خطأ أثناء الاتصال بالـ AI: ' + err.message);
    } finally {
        btnAiDiscoverGroups.disabled = false;
        btnAiDiscoverGroups.dataset.loading = 'false';
        btnAiDiscoverGroups.innerHTML = '<span class="ai-spark-icon">✨</span><span>صيد وتحليل الجروبات بالـ AI</span>';
    }
}

if (btnAiDiscoverGroups) {
    btnAiDiscoverGroups.addEventListener('click', aiDiscoverGroupsUI);
}

// 7. اعتماد المرشحين كحوض نشر مباشر
if (btnAdoptCandidates) {
    btnAdoptCandidates.addEventListener('click', () => {
        if (!latestAiCandidates || latestAiCandidates.length === 0) return;

        const formatted = latestAiCandidates.map((g, idx) => ({
            id: `grp_${Date.now()}_${idx}`,
            name: g.name || `مجموعة مستهدفة ${idx + 1}`,
            url: `https://www.facebook.com/groups/search/groups/?q=${encodeURIComponent(g.name || '')}`,
            members: g.members || '+100k عضو',
            isBackup: Boolean(g.isBackup || idx >= 3)
        }));

        renderTargetGroupsTable(formatted);
        showTgFeedback(groupsStatusFeedback, 'تم نقل الجروبات الـ 6 المقترحة إلى جدول الحوض النشط! اضغط "حفظ بالسحابة" لتثبيتها.', 'success');
        if (groupsTableBody) groupsTableBody.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
}

// 7.9 صفحات وجروبات بوت النشر المحلي (البوت اللي على الجهاز بيقرا الإعدادات دي)
let groupSharePagesData = [];
let groupShareMeta = {};
let gsActiveTab = null;
let groupSharePollTimer = null;

function groupShareScanPending(p) {
    if (!p.enabled) return false;
    if (!p.scannedAt) return true;
    return p.scanRequestedAt && new Date(p.scanRequestedAt) > new Date(p.scannedAt);
}

// حالة نافذة دخول البوت: الطلب أو النافذة المفتوحة ليهم مدة، وبعدها الزر يرجع شغال
function gsLoginActive() {
    const l = groupShareMeta.botLogin;
    if (!l) return null;
    if (l.status === 'requested' && Date.now() - new Date(l.requestedAt) < 10 * 60 * 1000) return 'requested';
    if (l.status === 'open' && Date.now() - new Date(l.at) < 12 * 60 * 1000) return 'open';
    return null;
}

async function requestBotLogin() {
    const btn = document.getElementById('btnBotLogin');
    if (btn) btn.disabled = true;
    try {
        const data = await (await fetch('/api/group-share/bot-login', { method: 'POST', headers: await authHeaders() })).json();
        if (!data.success) throw new Error(data.message);
        groupShareMeta.botLogin = { status: 'requested', requestedAt: new Date().toISOString() };
    } catch (e) {
        groupShareMeta.botLogin = { status: 'error', message: e.message };
    }
    gsRenderTabs();
    if (gsLoginActive()) { clearTimeout(groupSharePollTimer); groupSharePollTimer = setTimeout(loadGroupSharePagesUI, 10000); }
}
window.requestBotLogin = requestBotLogin;

function gsLoginText() {
    const active = gsLoginActive();
    if (active === 'requested') return '⏳ نافذة فيسبوك هتفتح على الجهاز اللي عليه البوت خلال دقيقة...';
    if (active === 'open') return '🔓 النافذة مفتوحة على الجهاز: سجّل دخول بحساب أدمن الصفحة، وبعدين اقفل النافذة.';
    const l = groupShareMeta.botLogin;
    if (l?.status === 'done') return `✅ البوت مسجّل دخول · ${new Date(l.at).toLocaleString('ar-EG')}`;
    if (l?.status === 'not_logged_in') return '⚠️ النافذة اتقفلت من غير تسجيل دخول. دوس الزر وجرّب تاني.';
    if (l?.status === 'failed') return '⚠️ البوت ماقدرش يفتح النافذة. دوس الزر وجرّب تاني.';
    if (l?.status === 'error') return '⚠️ ' + l.message;
    return '';
}

function gsFindPage(pid) { return groupSharePagesData.find(p => String(p.id) === String(pid)); }

function gsRenderBotStatus() {
    const el = document.getElementById('gsBotStatus');
    if (!el) return;
    const seen = groupShareMeta.botSeenAt ? new Date(groupShareMeta.botSeenAt) : null;
    if (!seen) {
        el.innerHTML = '<span style="color: var(--text-secondary);">⚪ البوت لسه ماظهرش من جهازك.</span>';
    } else if (Date.now() - seen.getTime() < 12 * 60 * 1000) {
        el.innerHTML = '<span style="color: #10b981;">🟢 البوت شغال على جهازك</span>';
    } else {
        el.innerHTML = `<span style="color: #f59e0b;">🔴 البوت مش شغال دلوقتي · آخر ظهور ${seen.toLocaleString('ar-EG')}</span>`;
    }
}

function renderGroupSharePages() {
    const listEl = document.getElementById('groupSharePagesList');
    if (!listEl) return;
    gsRenderBotStatus();
    if (groupSharePagesData.length === 0) {
        listEl.innerHTML = '<span style="font-size: 13px; color: var(--text-secondary);">مفيش صفحات مربوطة. اربط حساب Meta واختار صفحاتك الأول.</span>';
    } else {
        listEl.innerHTML = groupSharePagesData.map(p => {
            const pid = escapeHtml(String(p.id));
            let badge = '';
            if (p.enabled) {
                badge = groupShareScanPending(p)
                    ? '<span style="font-size: 11px; color: #f59e0b;">⏳ بيقرا الجروبات</span>'
                    : `<span id="gsBadge_${pid}" style="font-size: 11px; color: var(--text-secondary);">${gsBadgeText(p)}</span>`;
            }
            return `<label class="gs-page-row" ${String(gsActiveTab) === String(p.id) && p.enabled ? 'style="background: rgba(37,99,235,0.1);"' : ''}>
                <input type="checkbox" class="chk-group-share-page" value="${pid}" ${p.enabled ? 'checked' : ''} onchange="gsTogglePage('${pid}', this.checked)">
                <span style="flex: 1;">${escapeHtml(p.name || String(p.id))}</span>
                ${badge}
            </label>`;
        }).join('');
    }
    gsRenderTabs();
}

function gsRenderTabs() {
    const bar = document.getElementById('gsTabsBar');
    const body = document.getElementById('gsTabBody');
    if (!bar || !body) return;
    const enabled = groupSharePagesData.filter(p => p.enabled);
    if (enabled.length === 0) {
        bar.innerHTML = '';
        body.innerHTML = '<span style="font-size: 13px; color: var(--text-secondary);">علّم على صفحة من اليمين عشان يظهرلها تبويب فيه التيليجرام والجروبات بتوعها.</span>';
        return;
    }
    if (!enabled.some(p => String(p.id) === String(gsActiveTab))) gsActiveTab = enabled[0].id;
    bar.innerHTML = enabled.map(p => `<button type="button" class="gs-tab ${String(p.id) === String(gsActiveTab) ? 'active' : ''}" onclick="gsSelectTab('${escapeHtml(String(p.id))}')">${escapeHtml(p.name || String(p.id))}</button>`).join('');

    const p = gsFindPage(gsActiveTab);
    const pid = escapeHtml(String(p.id));
    const pending = groupShareScanPending(p);
    const avail = p.availableGroups || [];
    const selected = new Set(p.selectedGroups || []);
    let status;
    if (pending) status = '⏳ البوت اللي على جهازك بيقرا الجروبات اللي الصفحة منضمة ليها... (أقل من دقيقة لو الجهاز شغال)';
    else if (p.scanError === 'NOT_LOGGED_IN') status = '⚠️ البوت مش مسجّل دخول فيسبوك على الجهاز. دوس «تسجيل دخول البوت»، والجروبات هتتحدّث لوحدها بعد الدخول.';
    else if (p.scanError === 'NO_GROUPS_JOINED') status = 'ℹ️ فيسبوك لسه مش معتبر الصفحة دي منضمة لأي جروب. لو لسه منضم، استنى كام دقيقة لحد ما خيار «مشاركة في مجموعة» يظهر، ودوس تحديث.';
    else if (p.scanError === 'NO_POST_TO_SHARE') status = 'ℹ️ مالقيتش بوست على الصفحة أفتح منه المشاركة. انشر بوست واحد على الأقل، وبعدين دوس تحديث.';
    else if (p.scanError) status = '⚠️ تعذر قراءة الجروبات آخر مرة. دوس تحديث تاني.';
    else status = `✓ ${avail.length} جروب الصفحة منضمة ليهم · آخر تحديث ${new Date(p.scannedAt).toLocaleString('ar-EG')}`;

    const tgHint = 'Chat ID';
    const tgLinked = Boolean(p.telegramChatId && (p.telegramBotSet || p._botDraft));
    const rows = avail.map(g => {
        const name = typeof g === 'string' ? g : g.name;
        const privacy = typeof g === 'string' ? '' : (g.privacy || '');
        return `<label class="gs-group-row" data-name="${escapeHtml(name.toLowerCase())}" style="display: flex; align-items: center; gap: 8px; padding: 4px 2px; font-size: 13px; cursor: pointer;">
            <input type="checkbox" class="chk-gs-group" value="${escapeHtml(name)}" ${selected.has(name) ? 'checked' : ''} onchange="gsGroupChanged()">
            <span>${escapeHtml(name)}</span>
            ${privacy ? `<span style="font-size: 11px; color: var(--text-secondary);">${escapeHtml(privacy)}</span>` : ''}
        </label>`;
    }).join('');

    const mode = p.captionMode === 'exact' ? 'exact' : 'ai';
    const captionBox = `
        <div class="gs-box">
            <div style="font-weight: 600; font-size: 13px; margin-bottom: 8px;">✍️ الكلام اللي بيتكتب مع المشاركة في الجروب</div>
            <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 13px; padding: 4px 0; cursor: pointer;">
                <input type="radio" name="gsCaptionMode" value="ai" ${mode === 'ai' ? 'checked' : ''} onchange="gsCaptionModeChanged('ai')">
                <span><b>كابشن وهاشتاجات بالذكاء الاصطناعي</b><br><span style="font-size: 12px; color: var(--text-secondary);">بيفهم موضوع البوست من الكابشن، ونشاط الصفحة من تحليل الموقع اللي في الرد التلقائي، وبيكتب كابشن وهاشتاجات مناسبين.</span></span>
            </label>
            <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 13px; padding: 4px 0; cursor: pointer;">
                <input type="radio" name="gsCaptionMode" value="exact" ${mode === 'exact' ? 'checked' : ''} onchange="gsCaptionModeChanged('exact')">
                <span><b>كلام البوست زي ما هو</b><br><span style="font-size: 12px; color: var(--text-secondary);">نفس كابشن البوست الأصلي من غير أي تغيير.</span></span>
            </label>
            ${mode === 'ai' && !p.hasSiteAnalysis ? `<div style="font-size: 12px; color: #f59e0b; margin-top: 6px;">⚠️ الصفحة دي لسه مالهاش تحليل موقع، فالكابشن هيتكتب من البوست واسم الصفحة بس. <a href="#" onclick="switchTab('autoreply'); return false;">حلّل موقع الصفحة من الرد التلقائي</a> عشان الكابشن يبقى أدق.</div>` : ''}
        </div>`;

    body.innerHTML = captionBox + `
        <div class="gs-box" id="gsTgBox">
            <div style="font-weight: 600; font-size: 13px; margin-bottom: 8px;">📲 تيليجرام الصفحة ${tgLinked ? '<span style="font-size: 11px; color: #10b981;">✓ مربوط</span>' : '<span style="font-size: 11px; color: #f59e0b;">مش مربوط: الصفحة دي مش هيوصلها إشعارات</span>'}</div>
            <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
                <input type="text" id="gsTgChat" class="settings-input" value="${escapeHtml(p.telegramChatId || '')}" placeholder="Chat ID (${tgHint})" style="flex: 1; min-width: 180px; padding: 6px 10px; font-size: 13px;" oninput="gsTgChanged()">
                <input type="password" id="gsTgBot" class="settings-input" value="${escapeHtml(p._botDraft || '')}" placeholder="${p.telegramBotSet ? 'توكن بوت محفوظ (سيبه فاضي)' : 'توكن البوت'}" style="flex: 1; min-width: 180px; padding: 6px 10px; font-size: 13px;" autocomplete="off" oninput="gsTgChanged()">
                <button type="button" class="btn-secondary" style="padding: 6px 12px; font-size: 12px;" onclick="gsTestTelegram()">📨 إرسال رسالة تجريبية</button>
            </div>
            <div id="gsTgResult" style="font-size: 12px; margin-top: 6px;"></div>
        </div>
        <div class="gs-box">
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 12px; margin-bottom: 8px;">
                <span style="flex: 1; min-width: 200px;">${status}</span>
                <button type="button" class="btn-secondary" style="padding: 5px 12px; font-size: 12px;" onclick="requestGroupShareScan('${pid}')" ${pending ? 'disabled' : ''}>🔄 تحديث قائمة الجروبات</button>
                <button type="button" id="btnBotLogin" class="btn-secondary" style="padding: 5px 12px; font-size: 12px;" onclick="requestBotLogin()" ${gsLoginActive() ? 'disabled' : ''}>🔑 تسجيل دخول البوت</button>
                <span style="flex-basis: 100%;" role="status">${escapeHtml(gsLoginText())}</span>
            </div>
            ${avail.length ? `
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 6px;">
                <input type="text" class="settings-input" placeholder="🔍 دوّر على جروب..." style="flex: 1; min-width: 160px; padding: 6px 10px; font-size: 13px;" oninput="filterGroupShareRows(this.value)">
                <button type="button" class="btn-secondary" style="padding: 5px 12px; font-size: 12px;" onclick="toggleAllGroupShare(true)">تحديد الكل</button>
                <button type="button" class="btn-secondary" style="padding: 5px 12px; font-size: 12px;" onclick="toggleAllGroupShare(false)">إلغاء الكل</button>
            </div>
            <div style="font-size: 12px; margin-bottom: 6px;" id="gsCounter"></div>
            <div class="gs-groups-list" id="gsGroupsList">${rows}</div>` : ''}
        </div>`;
    gsRefreshCounters();
}

function gsSelectTab(pid) { gsActiveTab = pid; renderGroupSharePages(); }
window.gsSelectTab = gsSelectTab;

function gsGroupChanged() {
    const p = gsFindPage(gsActiveTab);
    if (!p) return;
    p.selectedGroups = Array.from(document.querySelectorAll('#gsGroupsList .chk-gs-group')).filter(c => c.checked).map(c => c.value);
    p._dirtyGroups = true;
    gsRefreshCounters();
    const badge = document.getElementById(`gsBadge_${p.id}`);
    if (badge) badge.textContent = gsBadgeText(p);
    // حفظ تلقائي بعد ما تخلص تعليم (من غير ما نعيد رسم القايمة)
    clearTimeout(gsAutoSaveTimer);
    const statusEl = document.getElementById('groupSharePagesStatus');
    if (statusEl) { statusEl.textContent = '…بيتحفظ'; statusEl.style.color = ''; }
    gsAutoSaveTimer = setTimeout(() => saveGroupSharePagesUI(false, true), 1200);
}
window.gsGroupChanged = gsGroupChanged;

let gsAutoSaveTimer = null;
function gsBadgeText(p) {
    const n = (p.selectedGroups || []).length;
    const total = (p.availableGroups || []).length;
    return n ? `${n} من ${total} مختار` : (total ? `كل الـ ${total}` : '');
}

function gsCaptionModeChanged(mode) {
    const p = gsFindPage(gsActiveTab);
    if (!p) return;
    p.captionMode = mode === 'exact' ? 'exact' : 'ai';
    p._dirtyCaption = true;
    gsRenderTabs();
    saveGroupSharePagesUI(false, true);
}
window.gsCaptionModeChanged = gsCaptionModeChanged;

function gsTgChanged() {
    const p = gsFindPage(gsActiveTab);
    if (!p) return;
    p.telegramChatId = (document.getElementById('gsTgChat') || {}).value || '';
    p._botDraft = (document.getElementById('gsTgBot') || {}).value || '';
    p._dirtyTg = true;
}
window.gsTgChanged = gsTgChanged;

function gsRefreshCounters() {
    const el = document.getElementById('gsCounter');
    if (!el) return;
    const all = document.querySelectorAll('#gsGroupsList .chk-gs-group');
    const checked = Array.from(all).filter(c => c.checked).length;
    const perPost = Number((document.getElementById('groupShareCountInput') || {}).value) || 8;
    el.textContent = checked === 0
        ? `محدّد 0 من ${all.length}: البوت هيلف على كل الجروبات.`
        : `محدّد ${checked} من ${all.length}: كل بوست بيتنشر في ${Math.min(perPost, checked)} منهم عشوائي، ومن غير تكرار لحد ما الـ ${checked} يخلصوا.`;
}
window.gsRefreshCounters = gsRefreshCounters;

function filterGroupShareRows(q) {
    const term = String(q || '').trim().toLowerCase();
    document.querySelectorAll('#gsGroupsList .gs-group-row').forEach(r => {
        r.style.display = !term || (r.dataset.name || '').includes(term) ? 'flex' : 'none';
    });
}
window.filterGroupShareRows = filterGroupShareRows;

function toggleAllGroupShare(on) {
    document.querySelectorAll('#gsGroupsList .chk-gs-group').forEach(c => {
        if (c.closest('.gs-group-row').style.display !== 'none') c.checked = on;
    });
    gsGroupChanged();
}
window.toggleAllGroupShare = toggleAllGroupShare;

// تفعيل/إلغاء صفحة بيتحفظ فوراً عشان البوت يبدأ يقرا جروباتها ومايرجعش الاختيار القديم
async function gsTogglePage(pid, on) {
    const p = gsFindPage(pid);
    if (!p) return;
    p.enabled = on;
    if (on) gsActiveTab = pid;
    renderGroupSharePages();
    await saveGroupSharePagesUI(true);
}
window.gsTogglePage = gsTogglePage;

async function gsTestTelegram() {
    const p = gsFindPage(gsActiveTab);
    const out = document.getElementById('gsTgResult');
    if (!p || !currentAuthUser) return;
    gsTgChanged();
    if (out) { out.textContent = '⏳ جاري الإرسال...'; out.style.color = ''; }
    try {
        const res = await fetch('/api/group-share/test-telegram', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: currentAuthUser.id, pageId: p.id, chatId: p.telegramChatId || '', botToken: p._botDraft || '' })
        });
        const data = await res.json();
        if (out) {
            out.textContent = (data.success ? '✅ ' : '❌ ') + (data.message || '');
            out.style.color = data.success ? '#10b981' : '#ef4444';
        }
    } catch (err) {
        if (out) { out.textContent = '❌ تعذر الاتصال بالخادم'; out.style.color = '#ef4444'; }
    }
}
window.gsTestTelegram = gsTestTelegram;

async function requestGroupShareScan(pid) {
    if (!currentAuthUser) return;
    try {
        await saveGroupSharePagesUI(true);
        const res = await fetch('/api/group-share/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: currentAuthUser.id, scanPageId: pid })
        });
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'تعذر الطلب');
        await loadGroupSharePagesUI();
    } catch (err) {
        alert('❌ ' + err.message);
    }
}
window.requestGroupShareScan = requestGroupShareScan;

// الضغط على كروت الخطوات: كل كارت بيفتح الجزء بتاعه
function gsFlash(el) {
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('gs-flash');
    setTimeout(() => el.classList.remove('gs-flash'), 1600);
}
function gsStepClick(step) {
    document.querySelectorAll('.gs-step-card').forEach(c => c.classList.toggle('active', c.dataset.step === step));
    if (step === 'pages') {
        gsFlash(document.querySelector('.gs-pages-col'));
        return;
    }
    if (step === 'telegram') {
        const box = document.getElementById('gsTgBox');
        if (!box) {
            gsFlash(document.querySelector('.gs-pages-col'));
            const out = document.getElementById('groupSharePagesStatus');
            if (out) { out.textContent = 'علّم على صفحة الأول، وهيظهر تيليجرام الصفحة في تبويبها.'; out.style.color = '#f59e0b'; }
            return;
        }
        gsFlash(box);
        setTimeout(() => { const i = document.getElementById('gsTgChat'); if (i) i.focus(); }, 400);
    }
}
window.gsStepClick = gsStepClick;

async function loadGroupSharePagesUI() {
    const listEl = document.getElementById('groupSharePagesList');
    if (!listEl) return;
    if (!currentAuthUser) {
        listEl.innerHTML = '<span style="font-size: 13px; color: var(--text-secondary);">سجّل الدخول الأول.</span>';
        return;
    }
    try {
        const res = await fetch(`/api/group-share/settings?userId=${encodeURIComponent(currentAuthUser.id)}`);
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'تعذر التحميل');

        // نحافظ على التعديلات اللي لسه ماتحفظتش (جروبات وتيليجرام)
        const old = new Map(groupSharePagesData.map(p => [String(p.id), p]));
        groupSharePagesData = (Array.isArray(data.pages) ? data.pages : []).map(p => {
            const o = old.get(String(p.id));
            if (o && o._dirtyGroups) { p.selectedGroups = o.selectedGroups; p._dirtyGroups = true; }
            if (o && o._dirtyTg) { p.telegramChatId = o.telegramChatId; p._botDraft = o._botDraft; p._dirtyTg = true; }
            if (o && o._dirtyCaption) { p.captionMode = o.captionMode; p._dirtyCaption = true; }
            return p;
        });
        groupShareMeta = { botSeenAt: data.botSeenAt || null, botLogin: data.botLogin || null, accountTelegramSet: data.accountTelegramSet === true };
        const countInput = document.getElementById('groupShareCountInput');
        if (countInput && document.activeElement !== countInput) countInput.value = data.groupsPerPost || 8;
        const showBrowser = document.getElementById('groupShareShowBrowser');
        if (showBrowser) showBrowser.checked = data.showBrowser === true;
        renderGroupSharePages();

        clearTimeout(groupSharePollTimer);
        const section = document.getElementById('telegramGroupsSection');
        if ((gsLoginActive() || groupSharePagesData.some(groupShareScanPending)) && section && section.style.display !== 'none') {
            groupSharePollTimer = setTimeout(loadGroupSharePagesUI, 10000);
        }
    } catch (err) {
        listEl.innerHTML = `<span style="font-size: 13px; color: #ef4444;">⚠️ ${escapeHtml(err.message)}</span>`;
    }
}

async function saveGroupSharePagesUI(quiet, noReload) {
    const statusEl = document.getElementById('groupSharePagesStatus');
    const btn = document.getElementById('btnSaveGroupSharePages');
    if (!currentAuthUser) return;

    const enabledPageIds = groupSharePagesData.filter(p => p.enabled).map(p => String(p.id));
    const countInput = document.getElementById('groupShareCountInput');
    const showBrowser = document.getElementById('groupShareShowBrowser');
    const selectedGroupsByPage = {};
    const captionModeByPage = {};
    const pageTelegram = {};
    groupSharePagesData.forEach(p => {
        if (p._dirtyGroups) selectedGroupsByPage[p.id] = p.selectedGroups || [];
        if (p._dirtyTg) pageTelegram[p.id] = { chatId: p.telegramChatId || '', botToken: p._botDraft || '' };
        if (p._dirtyCaption) captionModeByPage[p.id] = p.captionMode;
    });

    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/group-share/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: currentAuthUser.id,
                enabledPageIds,
                groupsPerPost: Number(countInput ? countInput.value : 8),
                showBrowser: showBrowser ? showBrowser.checked : false,
                selectedGroupsByPage,
                captionModeByPage,
                pageTelegram
            })
        });
        const data = await res.json();
        if (data.success) {
            groupSharePagesData.forEach(p => { delete p._dirtyGroups; delete p._dirtyTg; delete p._botDraft; delete p._dirtyCaption; });
        }
        if (statusEl && (!quiet || !data.success)) {
            statusEl.textContent = data.success ? '✓ تم الحفظ. البوت هيطبّق التغيير خلال دقيقة.' : ('❌ ' + (data.message || 'تعذر الحفظ'));
            statusEl.style.color = data.success ? '#10b981' : '#ef4444';
        }
        if (data.success && !noReload) await loadGroupSharePagesUI();
    } catch (err) {
        if (statusEl) {
            statusEl.textContent = '❌ تعذر الاتصال بالخادم';
            statusEl.style.color = '#ef4444';
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}
window.saveGroupSharePagesUI = saveGroupSharePagesUI;

// 8. جلب حوض الجروبات المستهدفة النشطة
async function loadTargetGroupsUI() {
    try {
        const userId = currentAuthUser ? currentAuthUser.id : '';
        const res = await fetch(`/api/groups/target-list?userId=${encodeURIComponent(userId)}`);
        const data = await res.json();
        if (data.success && Array.isArray(data.groups)) {
            renderTargetGroupsTable(data.groups);
        }
    } catch (err) {
        console.warn('Error loading target groups:', err);
    }
}

function renderTargetGroupsTable(groups = []) {
    if (!groupsTableBody) return;
    groupsTableBody.innerHTML = '';

    const list = Array.isArray(groups) ? groups : [];
    if (targetPoolCountBadge) {
        targetPoolCountBadge.textContent = `${list.length} جروب في الحوض (تدوير 5 يومياً)`;
    }

    if (list.length === 0) {
        groupsTableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; color: var(--text-secondary); padding: 24px;">
                    لا توجد مجموعات مضافة حالياً. اضغط "صيد الجروبات بالـ AI" بالأعلى أو "إضافة جروب إضافي"!
                </td>
            </tr>
        `;
        return;
    }

    list.forEach((g, idx) => {
        const tr = document.createElement('tr');
        tr.dataset.groupId = g.id || `grp_${idx + 1}`;
        const isBackup = Boolean(g.isBackup);
        const groupUrl = g.url || `https://www.facebook.com/groups/search/groups/?q=${encodeURIComponent(g.name || '')}`;

        tr.innerHTML = `
            <td style="color: var(--text-secondary); font-weight: 700;">${idx + 1}</td>
            <td>
                <input type="text" class="group-input-text group-name-field" value="${escapeHtml(g.name || '')}" placeholder="اسم الجروب">
            </td>
            <td>
                <input type="url" class="group-input-text group-url-field" value="${escapeHtml(groupUrl)}" placeholder="رابط الجروب في فيسبوك">
            </td>
            <td>
                <select class="group-role-select">
                    <option value="primary" ${!isBackup ? 'selected' : ''}>🎯 أساسي (نشر رئيسي)</option>
                    <option value="backup" ${isBackup ? 'selected' : ''}>🛡️ احتياطي (بديل تدوير)</option>
                </select>
            </td>
            <td>
                <span class="group-members-badge">${escapeHtml(g.members || '+100k')}</span>
            </td>
            <td>
                <div class="group-actions-cell">
                    <a href="${escapeHtml(groupUrl)}" target="_blank" rel="noopener noreferrer" class="btn-visit-group" title="فتح الجروب في فيسبوك للانضمام">انضمام ↗</a>
                    <button type="button" class="btn-del-group-row" title="حذف الجروب">🗑️</button>
                </div>
            </td>
        `;

        // زر الحذف
        const btnDel = tr.querySelector('.btn-del-group-row');
        if (btnDel) {
            btnDel.addEventListener('click', () => {
                tr.remove();
                reindexGroupsTable();
            });
        }

        // تحديث رابط الانضمام عند تعديل الرابط
        const urlInput = tr.querySelector('.group-url-field');
        const visitLink = tr.querySelector('.btn-visit-group');
        if (urlInput && visitLink) {
            urlInput.addEventListener('input', () => {
                visitLink.href = urlInput.value.trim() || '#';
            });
        }

        groupsTableBody.appendChild(tr);
    });
}

function reindexGroupsTable() {
    if (!groupsTableBody) return;
    const rows = groupsTableBody.querySelectorAll('tr');
    rows.forEach((r, idx) => {
        const firstCol = r.querySelector('td:first-child');
        if (firstCol) firstCol.textContent = idx + 1;
    });
    if (targetPoolCountBadge) {
        targetPoolCountBadge.textContent = `${rows.length} جروب في الحوض (تدوير 5 يومياً)`;
    }
}

// 9. إضافة سطر جروب جديد يدوياً
function addNewGroupRowUI() {
    if (!groupsTableBody) return;
    const emptyRow = groupsTableBody.querySelector('td[colspan="6"]');
    if (emptyRow) groupsTableBody.innerHTML = '';

    const currentCount = groupsTableBody.querySelectorAll('tr').length;
    const newGroup = {
        id: `grp_${Date.now()}`,
        name: `مجموعة فيسبوك جديدة ${currentCount + 1}`,
        url: 'https://www.facebook.com/groups/',
        members: '+100k عضو',
        isBackup: currentCount >= 3
    };

    const currentList = collectGroupsFromTable();
    currentList.push(newGroup);
    renderTargetGroupsTable(currentList);

    const lastRow = groupsTableBody.querySelector('tr:last-child .group-name-field');
    if (lastRow) {
        lastRow.focus();
        lastRow.select();
    }
}

if (btnAddGroupRow) {
    btnAddGroupRow.addEventListener('click', addNewGroupRowUI);
}

function collectGroupsFromTable() {
    if (!groupsTableBody) return [];
    const rows = groupsTableBody.querySelectorAll('tr');
    const list = [];
    rows.forEach((r, idx) => {
        const nameInput = r.querySelector('.group-name-field');
        const urlInput = r.querySelector('.group-url-field');
        const roleSelect = r.querySelector('.group-role-select');
        const membersBadge = r.querySelector('.group-members-badge');

        if (nameInput && urlInput) {
            const name = nameInput.value.trim();
            const url = urlInput.value.trim();
            const isBackup = roleSelect ? roleSelect.value === 'backup' : idx >= 3;
            const members = membersBadge ? membersBadge.textContent.trim() : '+100k عضو';

            if (name || url) {
                list.push({
                    id: r.dataset.groupId || `grp_${idx + 1}`,
                    name: name || `مجموعة ${idx + 1}`,
                    url: url || `https://www.facebook.com/groups/search/groups/?q=${encodeURIComponent(name || '')}`,
                    members: members,
                    isBackup: isBackup
                });
            }
        }
    });
    return list;
}

// 10. حفظ قائمة الجروبات بالسحابة (Supabase)
async function saveGroupsPoolUI() {
    if (!btnSaveGroupsPool) return;
    if (btnSaveGroupsPool.dataset.loading === 'true') return;

    try {
        btnSaveGroupsPool.dataset.loading = 'true';
        btnSaveGroupsPool.disabled = true;
        btnSaveGroupsPool.innerHTML = '<span>⏳ جاري الحفظ بالسحابة...</span>';

        const groups = collectGroupsFromTable();
        const userId = currentAuthUser ? currentAuthUser.id : '';

        const res = await fetch('/api/groups/target-list', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, groups })
        });

        const data = await res.json();
        if (data.success) {
            showTgFeedback(groupsStatusFeedback, `تم حفظ ${groups.length} مجموعات بنجاح في السحابة! سيتم تدوير النشر عليها تلقائياً عبر التيليجرام 🎯`, 'success');
        } else {
            showTgFeedback(groupsStatusFeedback, data.message || 'فشل حفظ قائمة المجموعات.', 'error');
        }
    } catch (err) {
        showTgFeedback(groupsStatusFeedback, 'خطأ أثناء الاتصال بالخادم: ' + err.message, 'error');
    } finally {
        btnSaveGroupsPool.disabled = false;
        btnSaveGroupsPool.dataset.loading = 'false';
        btnSaveGroupsPool.innerHTML = '<span>💾 حفظ قائمة الجروبات بالسحابة (Supabase)</span>';
    }
}

if (btnSaveGroupsPool) {
    btnSaveGroupsPool.addEventListener('click', saveGroupsPoolUI);
}

// أزرار الإضافة السريعة وإطلاق السحابة لمجموعات فيسبوك
const inputQuickGroupId = document.getElementById('inputQuickGroupId');
const btnQuickAddGroup = document.getElementById('btnQuickAddGroup');
const textareaBulkGroupIds = document.getElementById('textareaBulkGroupIds');
const btnBulkAddGroups = document.getElementById('btnBulkAddGroups');
const btnTriggerCloudShareWeb = document.getElementById('btnTriggerCloudShareWeb');
const quickGroupFeedback = document.getElementById('quickGroupFeedback');

if (btnQuickAddGroup && inputQuickGroupId) {
    btnQuickAddGroup.addEventListener('click', () => {
        const val = inputQuickGroupId.value.trim();
        if (!val) return;
        const idMatch = val.match(/groups\/([0-9]+)/) || val.match(/([0-9]{8,})/);
        const gId = idMatch ? idMatch[1] : val.replace(/https?:\/\/.*facebook\.com\/groups\//, '').replace(/\/.*$/, '');
        const currentList = collectGroupsFromTable();
        const exists = currentList.some(g => String(g.id || g.url).includes(gId));
        if (!exists) {
            currentList.push({
                name: `مجموعة ${gId}`,
                url: `https://www.facebook.com/groups/${gId}/`,
                role: 'general',
                members: 'عامة'
            });
            renderTargetGroupsTable(currentList);
            inputQuickGroupId.value = '';
            showTgFeedback(quickGroupFeedback, `تمت إضافة المجموعة ${gId} إلى الجدول. اضغط "حفظ بالسحابة" للاعتماد.`, 'success');
        } else {
            showTgFeedback(quickGroupFeedback, `المجموعة ${gId} مضافة بالفعل بالجدول.`, 'info');
        }
    });
}

if (btnBulkAddGroups && textareaBulkGroupIds) {
    btnBulkAddGroups.addEventListener('click', async () => {
        const raw = textareaBulkGroupIds.value.trim();
        if (!raw) return;
        const lines = raw.split(/[\r\n,;]+/);
        const currentList = collectGroupsFromTable();
        let added = 0;
        for (const line of lines) {
            const item = line.trim();
            if (!item) continue;
            const idMatch = item.match(/groups\/([0-9]+)/) || item.match(/([0-9]{8,})/);
            const gId = idMatch ? idMatch[1] : item.replace(/https?:\/\/.*facebook\.com\/groups\//, '').replace(/\/.*$/, '');
            if (gId && !currentList.some(g => String(g.id || g.url).includes(gId))) {
                currentList.push({
                    name: `مجموعة ${gId}`,
                    url: `https://www.facebook.com/groups/${gId}/`,
                    role: 'general',
                    members: 'عامة'
                });
                added++;
            }
        }
        if (added > 0) {
            renderTargetGroupsTable(currentList);
            textareaBulkGroupIds.value = '';
            await saveGroupsPoolUI();
            showTgFeedback(quickGroupFeedback, `تمت إضافة (${added}) مجموعات وحفظها في السحابة بنجاح! 🚀`, 'success');
        } else {
            showTgFeedback(quickGroupFeedback, 'لم يتم العثور على مجموعات جديدة أو المعرفات مضافة مسبقاً.', 'info');
        }
    });
}

if (btnTriggerCloudShareWeb) {
    btnTriggerCloudShareWeb.addEventListener('click', async () => {
        try {
            btnTriggerCloudShareWeb.disabled = true;
            btnTriggerCloudShareWeb.innerHTML = '<span>⏳ جاري تشغيل السيرفر السحابي...</span>';
            const res = await fetch('/api/cloud/trigger-share', { method: 'POST' });
            const data = await res.json();
            if (data.success) {
                showTgFeedback(quickGroupFeedback, '✅ تم تشغيل السيرفر السحابي بنجاح! ستصلك التقارير ولقطة الشاشة الحية على التيليجرام فوراً 📢', 'success');
            } else {
                showTgFeedback(quickGroupFeedback, 'خطأ: ' + (data.message || 'فشل الاتصال'), 'error');
            }
        } catch (e) {
            showTgFeedback(quickGroupFeedback, 'خطأ: ' + e.message, 'error');
        } finally {
            btnTriggerCloudShareWeb.disabled = false;
            btnTriggerCloudShareWeb.innerHTML = '<span>🚀 إطلاق المشاركة السحابية الآن (GitHub Actions)</span>';
        }
    });
}

function toggleTgTokenVisibility() {
    if (!tgBotToken) return;
    if (tgBotToken.type === 'password') {
        tgBotToken.type = 'text';
        if (btnToggleTgToken) btnToggleTgToken.textContent = '🔒';
    } else {
        tgBotToken.type = 'password';
        if (btnToggleTgToken) btnToggleTgToken.textContent = '👁️';
    }
}

function adoptCandidatesUI() {
    if (!latestAiCandidates || latestAiCandidates.length === 0) return;
    const formatted = latestAiCandidates.map((g, idx) => ({
        id: `grp_${Date.now()}_${idx}`,
        name: g.name || `مجموعة مستهدفة ${idx + 1}`,
        url: `https://www.facebook.com/groups/search/groups/?q=${encodeURIComponent(g.name || '')}`,
        members: g.members || '+100k عضو',
        isBackup: Boolean(g.isBackup || idx >= 3)
    }));
    renderTargetGroupsTable(formatted);
    showTgFeedback(groupsStatusFeedback, 'تم نقل الجروبات الـ 6 المقترحة إلى جدول الحوض النشط! اضغط "حفظ بالسحابة" لتثبيتها.', 'success');
    if (groupsTableBody) groupsTableBody.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// تصدير كافة دوال التيليجرام والجروبات للـ window عالمياً
window.switchTab = switchTab;
window.testTelegramUI = testTelegramUI;
window.saveTelegramConfigUI = saveTelegramConfigUI;
window.aiDiscoverGroupsUI = aiDiscoverGroupsUI;
window.adoptCandidatesUI = adoptCandidatesUI;
window.addNewGroupRowUI = addNewGroupRowUI;
window.saveGroupsPoolUI = saveGroupsPoolUI;
window.toggleTgTokenVisibility = toggleTgTokenVisibility;
window.simulatePostNotificationUI = simulatePostNotificationUI;

// ========================================================
// 👑 نظام إدارة المشتركين والمنصة (Super Admin Management)
// ========================================================
let cachedAdminUsers = [];

function renderSubscriptionBadgeInHeader(sub) {
    if (!sub) return;
    let badge = document.getElementById('userSubscriptionBadge');
    if (!badge) {
        badge = document.createElement('span');
        badge.id = 'userSubscriptionBadge';
        badge.className = 'sub-header-badge';
        const metaInfo = document.querySelector('.user-meta-info');
        if (metaInfo) metaInfo.appendChild(badge);
    }

    if (sub.is_super_admin || sub.period === 'lifetime') {
        badge.innerHTML = sub.is_super_admin ? '👑 مدير المنصة (دائم)' : '⭐ اشتراك دائم';
        badge.style.borderColor = 'rgba(245, 158, 11, 0.4)';
        badge.style.color = '#fbbf24';
    } else {
        const days = sub.days_remaining !== undefined ? sub.days_remaining : 30;
        const hours = sub.hours_remaining;
        if (days > 1) {
            badge.innerHTML = `🟢 مفعّل (متبقي ${days} يوم)`;
        } else if (days === 1 && hours > 0) {
            badge.innerHTML = `🟢 مفعّل (متبقي ${hours} ساعة)`;
        } else {
            badge.innerHTML = `🟢 مفعّل (${sub.period === '1_day' ? 'يوم واحد' : days + ' يوم'})`;
        }
        badge.style.borderColor = 'rgba(16, 185, 129, 0.4)';
        badge.style.color = '#10b981';
    }
}

async function loadAdminUsersUI() {
    if (!currentAuthUser) return;
    const tbody = document.getElementById('adminUsersTableBody');
    if (!tbody) return;

    try {
        tbody.innerHTML = '<tr><td colspan="7" class="loading-td">جاري تحميل قائمة المشتركين وبياناتهم الحية...</td></tr>';
        const res = await fetch(`/api/admin/users?adminUserId=${encodeURIComponent(currentAuthUser.id)}`);
        const data = await res.json();

        if (data.success && Array.isArray(data.users)) {
            cachedAdminUsers = data.users;
            renderAdminStats(cachedAdminUsers);
            renderAdminUsersTable(cachedAdminUsers);
        } else {
            tbody.innerHTML = `<tr><td colspan="7" style="color: #ef4444; text-align: center; padding: 20px;">⚠️ ${data.message || 'تعذر جلب المستخدمين'}</td></tr>`;
        }
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="color: #ef4444; text-align: center; padding: 20px;">⚠️ خطأ في الاتصال: ${err.message}</td></tr>`;
    }
}

function renderAdminStats(users) {
    const total = users.length;
    const active = users.filter(u => u.status === 'active').length;
    const pending = users.filter(u => u.status === 'pending').length;
    const suspended = users.filter(u => u.status === 'suspended' || u.status === 'expired').length;

    const elTotal = document.getElementById('adminStatTotal');
    const elActive = document.getElementById('adminStatActive');
    const elPending = document.getElementById('adminStatPending');
    const elSuspended = document.getElementById('adminStatSuspended');
    const elAlert = document.getElementById('adminPendingAlert');
    const elAlertText = document.getElementById('adminPendingAlertText');

    if (elTotal) elTotal.textContent = total;
    if (elActive) elActive.textContent = active;
    if (elPending) elPending.textContent = pending;
    if (elSuspended) elSuspended.textContent = suspended;

    if (elAlert && elAlertText) {
        if (pending > 0) {
            elAlert.style.display = 'flex';
            elAlertText.textContent = `يوجد (${pending}) عميل جديد بانتظار موافقتك لتفعيل حساباتهم!`;
        } else {
            elAlert.style.display = 'none';
        }
    }
}

function renderAdminUsersTable(users) {
    const tbody = document.getElementById('adminUsersTableBody');
    if (!tbody) return;

    if (users.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 24px; color: var(--text-secondary);">لا يوجد مستخدمون مسجلون بعد.</td></tr>';
        return;
    }

    tbody.innerHTML = users.map(u => {
        const isSelf = u.is_super_admin || u.email === 'raslan.meet@gmail.com';
        const joinDate = u.created_at ? new Date(u.created_at).toLocaleDateString('ar-EG') : 'غير محدد';
        
        let statusBadge = '';
        if (u.status === 'active') statusBadge = '<span class="status-pill active">🟢 مفعّل</span>';
        else if (u.status === 'pending') statusBadge = '<span class="status-pill pending">🟡 في الانتظار</span>';
        else if (u.status === 'suspended') statusBadge = '<span class="status-pill suspended">⛔ موقوف</span>';
        else if (u.status === 'expired') statusBadge = '<span class="status-pill expired">⏰ منتهي</span>';

        let subPeriodText = '';
        const p = u.subscription?.period || '1_month';
        if (p === '1_day') subPeriodText = 'يوم واحد (تجربة)';
        else if (p === '1_month') subPeriodText = 'شهر واحد';
        else if (p === '3_months') subPeriodText = '3 شهور';
        else if (p === '6_months') subPeriodText = '6 شهور';
        else if (p === '1_year') subPeriodText = 'سنة كاملة';
        else if (p === 'lifetime') subPeriodText = 'دائم (مدى الحياة)';

        let remainingText = '';
        if (isSelf || p === 'lifetime') {
            remainingText = '<span style="color: #fbbf24; font-weight: bold;">دائم 👑</span>';
        } else if (u.subscription?.days_remaining !== null && u.subscription?.days_remaining !== undefined) {
            const days = u.subscription.days_remaining;
            const hours = u.subscription.hours_remaining;
            if (days > 1) {
                remainingText = `<span style="color: #10b981; font-weight: bold;">${days} يوم</span>`;
            } else if (days === 1 && hours > 0) {
                remainingText = `<span style="color: #f59e0b; font-weight: bold;">${hours} ساعة</span>`;
            } else if (days > 0) {
                remainingText = `<span style="color: #10b981; font-weight: bold;">${days} يوم</span>`;
            } else {
                remainingText = '<span style="color: #ef4444; font-weight: bold;">منتهي</span>';
            }
        } else {
            remainingText = '<span style="color: var(--text-secondary);">-</span>';
        }

        const chk = u.keys_checklist || {};
        const metaTag = chk.meta ? '<span class="key-tag yes" title="توكن فيسبوك مربوط">Meta ✓</span>' : '<span class="key-tag no">Meta ✗</span>';
        const groqTag = chk.groq ? '<span class="key-tag yes" title="مفتاح Groq موجود">Groq ✓</span>' : '<span class="key-tag no">Groq ✗</span>';
        const cloudTag = chk.cloudinary ? '<span class="key-tag yes" title="Cloudinary مربوط">Cloud ✓</span>' : '<span class="key-tag no">Cloud ✗</span>';
        const tgTag = chk.telegram ? '<span class="key-tag yes" title="تيليجرام مربوط">TG ✓</span>' : '<span class="key-tag no">TG ✗</span>';

        let actionsHtml = '';
        if (isSelf) {
            actionsHtml = '<span style="color: #fbbf24; font-weight: bold; font-size: 12px;">حساب المدير الأساسي 🛡️</span>';
        } else {
            actionsHtml = `
                <div class="action-btns-group">
                    <select id="subPeriod_${u.id}" class="select-period">
                        <option value="1_day" ${p === '1_day' ? 'selected' : ''}>1 يوم (تجربة)</option>
                        <option value="1_month" ${p === '1_month' ? 'selected' : ''}>1 شهر</option>
                        <option value="3_months" ${p === '3_months' ? 'selected' : ''}>3 شهور</option>
                        <option value="6_months" ${p === '6_months' ? 'selected' : ''}>6 شهور</option>
                        <option value="1_year" ${p === '1_year' ? 'selected' : ''}>سنة</option>
                        <option value="lifetime" ${p === 'lifetime' ? 'selected' : ''}>دائم</option>
                    </select>
                    <button type="button" class="btn-activate-user" onclick="adminUserAction('${u.id}', 'activate')" title="تفعيل أو تجديد الاشتراك">
                        <span>${u.status === 'active' ? 'تجديد' : '✓ تفعيل'}</span>
                    </button>
                    ${u.status === 'active' ? `
                        <button type="button" class="btn-suspend-user" onclick="adminUserAction('${u.id}', 'suspend')" title="إيقاف الحساب مؤقتاً">
                            <span>⛔ إيقاف</span>
                        </button>
                    ` : ''}
                </div>
            `;
        }

        return `
            <tr>
                <td>
                    <div class="user-cell">
                        <img src="${u.avatar_url || 'logo.png'}" alt="Avatar">
                        <div class="user-cell-meta">
                            <span class="user-cell-name">${escapeHtml(u.full_name || 'مستخدم')}</span>
                            <span class="user-cell-email">${escapeHtml(u.email || '')}</span>
                        </div>
                    </div>
                </td>
                <td style="color: var(--text-secondary);">${joinDate}</td>
                <td>${statusBadge}</td>
                <td>${subPeriodText}</td>
                <td>${remainingText}</td>
                <td>
                    <div class="keys-badges-row">
                        ${metaTag} ${groqTag} ${cloudTag} ${tgTag}
                    </div>
                </td>
                <td>${actionsHtml}</td>
            </tr>
        `;
    }).join('');
}

function filterAdminUsersTable() {
    const input = document.getElementById('inputSearchUsers');
    const q = (input?.value || '').trim().toLowerCase();
    if (!q) {
        renderAdminUsersTable(cachedAdminUsers);
        return;
    }
    const filtered = cachedAdminUsers.filter(u => 
        (u.full_name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
    );
    renderAdminUsersTable(filtered);
}

async function adminUserAction(targetUserId, action) {
    if (!currentAuthUser) return;
    const periodSelect = document.getElementById(`subPeriod_${targetUserId}`);
    const period = periodSelect ? periodSelect.value : '1_month';

    const confirmMsg = action === 'activate' 
        ? `هل أنت متأكد من تفعيل/تجديد حساب هذا العميل لمدة (${period})؟` 
        : 'هل أنت متأكد من إيقاف هذا الحساب؟';
    if (!confirm(confirmMsg)) return;

    try {
        const res = await fetch('/api/admin/user-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                adminUserId: currentAuthUser.id,
                targetUserId,
                action,
                period
            })
        });
        const data = await res.json();
        if (data.success) {
            alert(data.message);
            await loadAdminUsersUI();
        } else {
            alert('❌ فشل الإجراء: ' + data.message);
        }
    } catch (err) {
        alert('❌ خطأ في الاتصال: ' + err.message);
    }
}

// ========================================================
// 🚀 معالج التهيئة والربط الأولي (Onboarding Wizard)
// ========================================================
function openOnboardingWizardModal() {
    const m = document.getElementById('onboardingWizardModal');
    if (!m) return;
    
    const wGroq = document.getElementById('wizardGroqKey');
    const wCloud = document.getElementById('wizardCloudName');
    const wKey = document.getElementById('wizardCloudApiKey');
    const wSec = document.getElementById('wizardCloudApiSecret');
    const wMeta = document.getElementById('wizardMetaToken');
    const wTgToken = document.getElementById('wizardTgToken');
    const wTgChat = document.getElementById('wizardTgChatId');

    if (wGroq) wGroq.value = userConfig.groqApiKey || '';
    if (wCloud) wCloud.value = userConfig.cloudinary?.cloudName || '';
    if (wKey) wKey.value = userConfig.cloudinary?.apiKey || '';
    if (wSec) wSec.value = userConfig.cloudinary?.apiSecret || '';
    if (wMeta) wMeta.value = userConfig.metaToken || '';
    if (wTgToken) wTgToken.value = (userConfig.autoReplyConfig?.telegram?.botToken) || '';
    if (wTgChat) wTgChat.value = (userConfig.autoReplyConfig?.telegram?.chatId) || '';

    m.style.display = 'flex';
}

function closeOnboardingWizardModal() {
    const m = document.getElementById('onboardingWizardModal');
    if (m) m.style.display = 'none';
}

const btnCloseWizardModal = document.getElementById('btnCloseWizardModal');
if (btnCloseWizardModal) btnCloseWizardModal.addEventListener('click', closeOnboardingWizardModal);

async function testWizardGroqKey() {
    const input = document.getElementById('wizardGroqKey');
    const status = document.getElementById('wizardGroqStatus');
    const key = (input?.value || '').trim();
    if (!key) {
        if (status) { status.textContent = '⚠️ يرجى إدخال المفتاح أولاً'; status.style.color = '#f59e0b'; }
        return;
    }
    if (status) { status.textContent = '⏳ جاري التحقق...'; status.style.color = '#38bdf8'; }
    try {
        const res = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${key}` }
        });
        if (res.ok) {
            status.textContent = '✅ مفتاح Groq صالح ومتصل 100%!';
            status.style.color = '#10b981';
        } else {
            status.textContent = '❌ مفتاح خاطئ أو غير مصرح به';
            status.style.color = '#ef4444';
        }
    } catch (e) {
        status.textContent = '❌ تعذر الاتصال بـ Groq';
        status.style.color = '#ef4444';
    }
}

async function testWizardCloudinary() {
    const cloudName = document.getElementById('wizardCloudName')?.value.trim();
    const apiKey = document.getElementById('wizardCloudApiKey')?.value.trim();
    const apiSecret = document.getElementById('wizardCloudApiSecret')?.value.trim();
    const status = document.getElementById('wizardCloudStatus');

    if (!cloudName || !apiKey || !apiSecret) {
        if (status) { status.textContent = '⚠️ يرجى ملء كافة حقول Cloudinary'; status.style.color = '#f59e0b'; }
        return;
    }

    if (status) { status.textContent = '⏳ جاري الفحص...'; status.style.color = '#38bdf8'; }
    try {
        const res = await fetch('/api/verify-cloudinary', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cloudName, apiKey, apiSecret })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            status.textContent = '✅ الاتصال بـ Cloudinary ناجح 100%!';
            status.style.color = '#10b981';
        } else {
            status.textContent = `❌ ${data.message || 'بيانات خاطئة'}`;
            status.style.color = '#ef4444';
        }
    } catch (e) {
        status.textContent = '❌ تعذر اختبار Cloudinary';
        status.style.color = '#ef4444';
    }
}

let wizardDiscoveredPages = [];

async function fetchWizardPages() {
    const token = document.getElementById('wizardMetaToken')?.value.trim();
    const status = document.getElementById('wizardMetaStatus');
    const container = document.getElementById('wizardPagesContainer');
    const list = document.getElementById('wizardPagesList');

    if (!token) {
        if (status) { status.textContent = '⚠️ الصق رمز Meta Access Token أولاً'; status.style.color = '#f59e0b'; }
        return;
    }

    if (status) { status.textContent = '⏳ جاري جلب الصفحات من فيسبوك...'; status.style.color = '#38bdf8'; }
    try {
        const res = await fetch(`/api/meta/pages?accessToken=${encodeURIComponent(token)}`);
        const data = await res.json();
        if (data.success && Array.isArray(data.pages) && data.pages.length > 0) {
            wizardDiscoveredPages = data.pages;
            status.textContent = `✅ تم العثور على ${data.pages.length} صفحة بنجاح!`;
            status.style.color = '#10b981';
            
            if (container && list) {
                container.style.display = 'block';
                list.innerHTML = data.pages.map((p, idx) => `
                    <label style="display: flex; align-items: center; gap: 8px; padding: 6px; cursor: pointer; color: var(--text-primary);">
                        <input type="checkbox" class="chk-wizard-page" value="${p.id}" ${idx === 0 ? 'checked' : ''}>
                        <span>${escapeHtml(p.name)}</span>
                    </label>
                `).join('');
            }
        } else {
            status.textContent = `❌ ${data.message || 'لم يتم العثور على صفحات'}`;
            status.style.color = '#ef4444';
        }
    } catch (e) {
        status.textContent = '❌ تعذر الاتصال بـ Meta Graph API';
        status.style.color = '#ef4444';
    }
}

async function submitOnboardingWizard() {
    if (!currentAuthUser) return;
    const btn = document.getElementById('btnSaveOnboardingWizard');
    const feedback = document.getElementById('wizardFeedback');

    const groqKey = document.getElementById('wizardGroqKey')?.value.trim();
    const cloudName = document.getElementById('wizardCloudName')?.value.trim();
    const cloudApiKey = document.getElementById('wizardCloudApiKey')?.value.trim();
    const cloudApiSecret = document.getElementById('wizardCloudApiSecret')?.value.trim();
    const metaToken = document.getElementById('wizardMetaToken')?.value.trim();
    const tgToken = document.getElementById('wizardTgToken')?.value.trim();
    const tgChat = document.getElementById('wizardTgChatId')?.value.trim();

    if (!groqKey || !cloudName || !cloudApiKey || !cloudApiSecret || !metaToken) {
        if (feedback) {
            feedback.className = 'wizard-feedback error';
            feedback.textContent = '⚠️ يرجى إدخال كافة المفاتيح الإلزامية (Groq, Cloudinary, Meta) للمتابعة.';
            feedback.style.display = 'block';
        }
        return;
    }

    const selectedPageIds = Array.from(document.querySelectorAll('.chk-wizard-page:checked')).map(c => c.value);
    const selectedPages = wizardDiscoveredPages.filter(p => selectedPageIds.includes(p.id));

    try {
        if (btn) { btn.disabled = true; btn.textContent = '⏳ جاري الحفظ والتفعيل...'; }
        
        const res = await fetch('/api/user/onboarding-setup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: currentAuthUser.id,
                groqApiKey: groqKey,
                metaToken: metaToken,
                cloudinary: { cloudName, apiKey: cloudApiKey, apiSecret: cloudApiSecret },
                telegram: { botToken: tgToken, chatId: tgChat, enabled: Boolean(tgToken && tgChat) },
                selectedPages: selectedPages.length > 0 ? selectedPages : userConfig.pages
            })
        });

        const data = await res.json();
        if (data.success) {
            if (feedback) {
                feedback.className = 'wizard-feedback success';
                feedback.textContent = '🎉 تم حفظ كافة المفاتيح بنجاح! جاري تنشيط لوحة التحكم...';
                feedback.style.display = 'block';
            }
            await loadUserSettings();
            populateActiveAccounts();
            setTimeout(() => {
                closeOnboardingWizardModal();
                window.location.reload();
            }, 1200);
        } else {
            if (feedback) {
                feedback.className = 'wizard-feedback error';
                feedback.textContent = '❌ فشل الحفظ: ' + data.message;
                feedback.style.display = 'block';
            }
        }
    } catch (e) {
        if (feedback) {
            feedback.className = 'wizard-feedback error';
            feedback.textContent = '❌ خطأ في الاتصال: ' + e.message;
            feedback.style.display = 'block';
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '💾 حفظ وتفعيل كافة المفاتيح في حسابي والبدء فوراً 🚀'; }
    }
}

async function testSettingsGroqKey() {
    const input = document.getElementById('inputSettingsGroqKey');
    const status = document.getElementById('settingsGroqStatus');
    const key = (input?.value || '').trim();
    if (!key) {
        if (status) { status.textContent = '⚠️ يرجى إدخال المفتاح أولاً'; status.style.color = '#f59e0b'; }
        return;
    }
    if (status) { status.textContent = '⏳ جاري التحقق...'; status.style.color = '#38bdf8'; }
    try {
        const res = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${key}` }
        });
        if (res.ok) {
            status.textContent = '✅ مفتاح Groq صالح ومتصل بنجاح!';
            status.style.color = '#10b981';
        } else {
            status.textContent = '❌ مفتاح خاطئ أو غير مصرح به';
            status.style.color = '#ef4444';
        }
    } catch (e) {
        status.textContent = '❌ تعذر الاتصال بـ Groq';
        status.style.color = '#ef4444';
    }
}

// تصدير دوال الإدارة والـ Wizard عالمياً
window.loadAdminUsersUI = loadAdminUsersUI;
window.filterAdminUsersTable = filterAdminUsersTable;
window.adminUserAction = adminUserAction;
window.openOnboardingWizardModal = openOnboardingWizardModal;
window.closeOnboardingWizardModal = closeOnboardingWizardModal;
window.testWizardGroqKey = testWizardGroqKey;
window.testWizardCloudinary = testWizardCloudinary;
window.fetchWizardPages = fetchWizardPages;
window.submitOnboardingWizard = submitOnboardingWizard;
window.testSettingsGroqKey = testSettingsGroqKey;

// ═══════════════════════════════════════════════════════════════
// ميزة تكرار المنشور المجدول على جدول ومخطط المواعيد (Repeat on Grid)
// ═══════════════════════════════════════════════════════════════

let activeRepeatPost = null;

window.openRepeatPostModalById = function(id) {
    const post = (cachedScheduledPosts || []).find(p => String(p.id) === String(id));
    if (!post) {
        showAlert('المنشور المطلوب غير موجود!', 'error');
        return;
    }
    activeRepeatPost = post;

    const modal = document.getElementById('repeatPostModal');
    const sourceIdInput = document.getElementById('repeatSourcePostId');
    const summaryText = document.getElementById('repeatSummaryText');
    const summaryTime = document.getElementById('repeatSummaryTime');
    const summaryThumb = document.getElementById('repeatSummaryThumb');
    const countInput = document.getElementById('repeatCustomCountInput');
    const intervalSelect = document.getElementById('repeatCustomIntervalSelect');

    if (!modal) return;

    if (sourceIdInput) sourceIdInput.value = post.id;
    if (summaryText) summaryText.textContent = post.content ? post.content.slice(0, 60) + (post.content.length > 60 ? '...' : '') : 'وسائط بدون نص';

    const targetTime = post.scheduledTime || post.publishedAt || post.createdAt || new Date();
    const d = new Date(targetTime);
    if (summaryTime) {
        summaryTime.textContent = `⏰ توقيت المنشور الحالي: ${formatArabicSlot(d)}`;
    }

    if (summaryThumb) {
        if (post.mediaUrl) {
            summaryThumb.innerHTML = `<img src="${post.mediaUrl}" style="width:100%;height:100%;object-fit:cover;" alt="Thumb">`;
        } else {
            summaryThumb.innerHTML = `<span style="font-size:24px;">📝</span>`;
        }
    }

    if (countInput) countInput.value = 3;
    if (intervalSelect) intervalSelect.value = 1;

    updateRepeatUpcomingSlotsPreview();

    modal.style.setProperty('display', 'flex', 'important');
    modal.style.setProperty('z-index', '100000', 'important');
};

function closeRepeatPostModal() {
    const modal = document.getElementById('repeatPostModal');
    if (modal) modal.style.setProperty('display', 'none', 'important');
    activeRepeatPost = null;
}
window.closeRepeatPostModal = closeRepeatPostModal;

function updateRepeatUpcomingSlotsPreview() {
    const container = document.getElementById('repeatUpcomingSlotsList');
    if (!container || !activeRepeatPost) return;

    const countInput = document.getElementById('repeatCustomCountInput');
    const intervalSelect = document.getElementById('repeatCustomIntervalSelect');
    const count = Math.min(Math.max(parseInt(countInput?.value, 10) || 1, 1), 30);
    const step = Math.max(parseInt(intervalSelect?.value, 10) || 1, 1);

    const baseTimeIso = activeRepeatPost.scheduledTime || activeRepeatPost.publishedAt || activeRepeatPost.createdAt || new Date().toISOString();
    let current = new Date(baseTimeIso);

    container.innerHTML = '';
    for (let i = 1; i <= count; i++) {
        current = new Date(current);
        current.setUTCDate(current.getUTCDate() + step);

        const slotItem = document.createElement('div');
        slotItem.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:7px 12px;background:rgba(255,255,255,0.04);border-radius:6px;border:1px solid rgba(255,255,255,0.06);font-size:12px;';
        slotItem.innerHTML = `
            <span style="color:#fff;font-weight:600;">📅 موعد تكرار #${i}</span>
            <span style="color:#58a6ff;font-weight:700;">${formatArabicSlot(current)}</span>
        `;
        container.appendChild(slotItem);
    }
}

// أزرار الاختيارات السريعة
document.querySelectorAll('.btn-preset-repeat').forEach(btn => {
    btn.addEventListener('click', (e) => {
        const count = e.currentTarget.dataset.count;
        const interval = e.currentTarget.dataset.interval;
        const countInput = document.getElementById('repeatCustomCountInput');
        const intervalSelect = document.getElementById('repeatCustomIntervalSelect');
        if (countInput) countInput.value = count;
        if (intervalSelect) intervalSelect.value = interval;

        document.querySelectorAll('.btn-preset-repeat').forEach(b => {
            b.style.outline = 'none';
            b.style.boxShadow = 'none';
        });
        e.currentTarget.style.outline = '2px solid #58a6ff';
        e.currentTarget.style.boxShadow = '0 0 10px rgba(88, 166, 255, 0.4)';

        updateRepeatUpcomingSlotsPreview();
    });
});

const repeatCustomCountInputEl = document.getElementById('repeatCustomCountInput');
const repeatCustomIntervalSelectEl = document.getElementById('repeatCustomIntervalSelect');
if (repeatCustomCountInputEl) repeatCustomCountInputEl.addEventListener('input', updateRepeatUpcomingSlotsPreview);
if (repeatCustomIntervalSelectEl) repeatCustomIntervalSelectEl.addEventListener('change', updateRepeatUpcomingSlotsPreview);

const btnCloseRepeatModalEl = document.getElementById('btnCloseRepeatModal');
const btnCancelRepeatModalEl = document.getElementById('btnCancelRepeatModal');
if (btnCloseRepeatModalEl) btnCloseRepeatModalEl.addEventListener('click', closeRepeatPostModal);
if (btnCancelRepeatModalEl) btnCancelRepeatModalEl.addEventListener('click', closeRepeatPostModal);

const repeatPostModalEl = document.getElementById('repeatPostModal');
if (repeatPostModalEl) {
    repeatPostModalEl.addEventListener('click', (e) => {
        if (e.target === repeatPostModalEl) closeRepeatPostModal();
    });
}

// تأكيد التكرار وإرسال الطلب للسيرفر
const btnConfirmRepeatOnGridEl = document.getElementById('btnConfirmRepeatOnGrid');
if (btnConfirmRepeatOnGridEl) {
    btnConfirmRepeatOnGridEl.addEventListener('click', async () => {
        if (!activeRepeatPost) return;
        const countInput = document.getElementById('repeatCustomCountInput');
        const intervalSelect = document.getElementById('repeatCustomIntervalSelect');
        const daysCount = parseInt(countInput?.value, 10) || 1;
        const intervalDays = parseInt(intervalSelect?.value, 10) || 1;

        btnConfirmRepeatOnGridEl.disabled = true;
        btnConfirmRepeatOnGridEl.textContent = '⏳ جاري إنشاء النسخ على الجدول...';

        try {
            const res = await fetch('/api/scheduled/repeat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
                body: JSON.stringify({
                    postId: activeRepeatPost.id,
                    daysCount,
                    intervalDays,
                    timezoneOffset: new Date().getTimezoneOffset()
                })
            });
            const data = await res.json();
            if (data.success) {
                showAlert(`✅ ${data.message || 'تم تكرار المنشور بنجاح على الجدول!'}`, 'success');
                closeRepeatPostModal();
                await loadScheduledPosts();
            } else {
                showAlert(`❌ خطأ: ${data.message || 'تعذر تكرار المنشور'}`, 'error');
            }
        } catch (err) {
            console.error('Error repeating post:', err);
            showAlert('حدث خطأ أثناء الاتصال بالسيرفر لتكرار المنشور', 'error');
        } finally {
            btnConfirmRepeatOnGridEl.disabled = false;
            btnConfirmRepeatOnGridEl.textContent = '🔁 تكرار وإضافة للجدول الآن';
        }
    });
}

// ========================================================
// 🚀 معزز تفاعل فيسبوك بالحسابات المتعددة (FB Post Booster)
// ========================================================
let boosterPollingTimer = null;

async function loadBoosterUI() {
    try {
        const res = await fetch('/api/booster/status');
        const data = await res.json();
        if (data && data.success) {
            const st = data.data;
            renderBoosterAccounts(st.accounts || []);
            renderBoosterComments(st.comments || []);
            renderBoosterStatus(st);

            const chkAutoBoost = document.getElementById('chkAutoBoostDaemon');
            if (chkAutoBoost && st.config) {
                chkAutoBoost.checked = st.config.autoBoostNewPosts !== false;
            }
            const chkRandomize = document.getElementById('chkBoosterRandomizeTasks');
            if (chkRandomize && st.config && st.config.randomizeTasks !== undefined) {
                chkRandomize.checked = st.config.randomizeTasks !== false;
            }
            const chkThreads = document.getElementById('chkBoosterThreads');
            if (chkThreads && st.config && st.config.conversationThreads !== undefined) {
                chkThreads.checked = st.config.conversationThreads !== false;
            }
        }
    } catch (e) {
        console.error('Error loading booster status:', e);
    }

    loadBoosterRecentPosts();
}

async function loadBoosterRecentPosts() {
    const sel = document.getElementById('selectBoosterRecentPost');
    if (!sel) return;

    try {
        const res = await fetch('/api/scheduled?all=true');
        const posts = await res.json();
        if (Array.isArray(posts)) {
            const published = posts.filter(p => p.status === 'PUBLISHED');
            sel.innerHTML = '<option value="">-- اضغط للاختيار من المنشورات المنشورة في الصفحة --</option>';
            published.slice(0, 20).forEach(p => {
                const opt = document.createElement('option');
                const title = (p.content || p.hook || 'منشور بدون نص').substring(0, 48) + '...';
                let fbUrl = p.postUrl || '';
                if (!fbUrl && p.publishResults?.facebook?.post_id) {
                    const pid = String(p.publishResults.facebook.post_id).includes('_') ? p.publishResults.facebook.post_id.split('_')[1] : p.publishResults.facebook.post_id;
                    fbUrl = `https://www.facebook.com/RaslansMarketing/posts/${pid}`;
                }
                opt.value = fbUrl;
                opt.dataset.content = p.content || p.hook || '';
                const dateStr = p.scheduledTime ? new Date(p.scheduledTime).toLocaleDateString('ar-EG') : 'منشور';
                opt.textContent = `[${dateStr}] ${title}`;
                sel.appendChild(opt);
            });
        }
    } catch (e) {}
}

// تفاعل تغيير المنشور المختار
const selectBoosterRecentPost = document.getElementById('selectBoosterRecentPost');
if (selectBoosterRecentPost) {
    selectBoosterRecentPost.addEventListener('change', () => {
        const val = selectBoosterRecentPost.value;
        const txtUrl = document.getElementById('inputBoosterPostUrl');
        if (val && txtUrl) {
            txtUrl.value = val;
            const opt = selectBoosterRecentPost.options[selectBoosterRecentPost.selectedIndex];
            if (opt && opt.dataset.content) {
                txtUrl.dataset.postContent = opt.dataset.content;
            }
        }
    });
}

// زر لصق الرابط من الحافظة
const btnPastePostUrl = document.getElementById('btnPastePostUrl');
if (btnPastePostUrl) {
    btnPastePostUrl.addEventListener('click', async () => {
        try {
            const text = await navigator.clipboard.readText();
            const txtUrl = document.getElementById('inputBoosterPostUrl');
            if (text && txtUrl) {
                if (txtUrl.value.trim()) {
                    txtUrl.value += '\n' + text.trim();
                } else {
                    txtUrl.value = text.trim();
                }
                showAlert('تم لصق الرابط بنجاح!', 'success');
            }
        } catch (e) {
            showAlert('يرجى لصق الرابط يدوياً (Ctrl + V)', 'info');
        }
    });
}

// عرض بطاقات الحسابات
function renderBoosterAccounts(accounts) {
    const listEl = document.getElementById('boosterAccountsList');
    const badgeEl = document.getElementById('boosterBadgeAccounts');
    const countEl = document.getElementById('boosterAccountsCount');

    if (badgeEl) badgeEl.textContent = `${accounts.length} حساب`;
    if (countEl) countEl.textContent = accounts.length;

    if (!listEl) return;

    if (accounts.length === 0) {
        listEl.innerHTML = `
            <div class="empty-state-card">
                <span class="empty-icon">👤</span>
                <h4>لا توجد حسابات مسجلة بعد</h4>
                <p>انقر على "إضافة حساب فيسبوك جديد" لتسجيل أول حساب وسيحفظ النظام جلسته للأبد.</p>
            </div>
        `;
        return;
    }

    listEl.innerHTML = '';
    accounts.forEach(acc => {
        let statusBadgeHtml = '<span class="session-badge gray" title="لم يتم فحص صلاحية هذا الحساب بعد">⚪ غير مفحوص</span>';
        if (acc.sessionStatus === 'ACTIVE') {
            statusBadgeHtml = '<span class="session-badge green" title="الجلسة نشطة ومتصلة بنجاح">🟢 نشط</span>';
        } else if (acc.sessionStatus === 'EXPIRED') {
            statusBadgeHtml = '<span class="session-badge red" title="الجلسة منتهية، يرجى الضغط على تصفح لتسجيل الدخول">🔴 تسجيل دخول مطلوب</span>';
        } else if (acc.sessionStatus === 'CHECKPOINT') {
            statusBadgeHtml = '<span class="session-badge yellow" title="يتطلب تأكيد أمان أو كود تحقق">🟡 قفل مؤقت</span>';
        }

        const isFemale = acc.gender === 'female';
        const card = document.createElement('div');
        card.className = 'booster-account-card';
        card.innerHTML = `
            <div class="booster-acc-main">
                <div class="booster-acc-avatar">${isFemale ? '👩' : '👤'}</div>
                <div class="booster-acc-details">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <h4>${escapeHtml(acc.name)}</h4>
                        ${statusBadgeHtml}
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px;">
                        <p style="margin: 0;">UID: ${acc.uid || 'غير محدد'}</p>
                        <select class="gender-select-sm" title="تحديد جنس الحساب للتعليقات الذكية ومطابقة المؤنث والمذكر" onchange="updateBoosterAccountGender('${acc.id}', this.value)" style="padding: 2px 6px; border-radius: 6px; font-size: 11px; background: rgba(255,255,255,0.08); color: #e2e8f0; border: 1px solid rgba(255,255,255,0.15); cursor: pointer;">
                            <option value="male" ${!isFemale ? 'selected' : ''}>👨 ذكر</option>
                            <option value="female" ${isFemale ? 'selected' : ''}>👩 أنثى</option>
                        </select>
                    </div>
                </div>
            </div>
            <div class="booster-acc-actions">
                <button type="button" class="btn-icon-subtle" title="فتح المتصفح للحساب" onclick="openBoosterAccountBrowser('${acc.id}')">🌐 تصفح</button>
                <label class="switch-toggle" title="تفعيل/تعطيل الحساب">
                    <input type="checkbox" ${acc.enabled !== false ? 'checked' : ''} onchange="toggleBoosterAccount('${acc.id}', this.checked)">
                    <span class="slider-toggle"></span>
                </label>
                <button type="button" class="btn-icon-delete" title="حذف الحساب" onclick="deleteBoosterAccount('${acc.id}', '${escapeHtml(acc.name)}')">🗑️</button>
            </div>
        `;
        listEl.appendChild(card);
    });
}

function renderBoosterComments(comments) {
    const txt = document.getElementById('txtBoosterComments');
    const countBadge = document.getElementById('commentsCountBadge');
    if (countBadge) countBadge.textContent = comments.length;
    if (txt && !txt.dataset.userEdited) {
        txt.value = comments.join('\n');
    }
}

function renderBoosterStatus(st) {
    const btnStart = document.getElementById('btnStartBooster');
    const btnStop = document.getElementById('btnStopBooster');
    const progressTitle = document.getElementById('boosterProgressTitle');
    const progressPercent = document.getElementById('boosterProgressPercent');
    const progressBarFill = document.getElementById('boosterProgressBarFill');
    const headerStatus = document.getElementById('boosterHeaderStatus');

    if (st.isRunning) {
        if (btnStart) btnStart.style.display = 'none';
        if (btnStop) btnStop.style.display = 'flex';
        if (headerStatus) headerStatus.textContent = '⏳ جاري التفاعل النشط مع المنشورات...';

        let percent = 0;
        if (st.totalAccounts > 0) {
            percent = Math.round((st.currentAccountIndex / st.totalAccounts) * 100);
        }
        if (progressPercent) progressPercent.textContent = `${percent}%`;
        if (progressBarFill) progressBarFill.style.width = `${percent}%`;
        if (progressTitle) progressTitle.textContent = st.statusText || 'جاري التفاعل...';

        if (!boosterPollingTimer) {
            boosterPollingTimer = setInterval(pollBoosterStatus, 2000);
        }
    } else {
        if (btnStart) btnStart.style.display = 'flex';
        if (btnStop) btnStop.style.display = 'none';
        if (headerStatus) headerStatus.textContent = 'النظام جاهز ومحمي محلياً 🛡️';
        if (progressTitle) progressTitle.textContent = st.statusText || 'حالة التنفيذ: جاهز';

        if (boosterPollingTimer) {
            clearInterval(boosterPollingTimer);
            boosterPollingTimer = null;
        }
    }

    renderBoosterLogs(st.logs || []);
}

function renderBoosterLogs(logs) {
    const container = document.getElementById('boosterLogsContainer');
    if (!container) return;

    if (logs.length === 0) {
        container.innerHTML = `
            <div class="log-line info">
                <span class="log-time">--:--:--</span>
                <span class="log-msg">جاهز لبدء التفاعل بمجرد إدخال الرابط والضغط على "ابدأ".</span>
            </div>
        `;
        return;
    }

    container.innerHTML = logs.map(l => `
        <div class="log-line ${l.type || 'info'}">
            <span class="log-time">[${l.time}]</span>
            <span class="log-msg">${escapeHtml(l.message)}</span>
        </div>
    `).join('');
}

async function pollBoosterStatus() {
    try {
        const res = await fetch('/api/booster/status');
        const data = await res.json();
        if (data && data.success) {
            renderBoosterStatus(data.data);
        }
    } catch (e) {}
}

// تشغيل متصفح لحساب
async function openBoosterAccountBrowser(accountId) {
    showAlert('جاري فتح متصفح Chrome للحساب...', 'info');
    try {
        const res = await fetch('/api/booster/open-browser', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId })
        });
        const data = await res.json();
        if (data.success) {
            showAlert('تم فتح المتصفح بنجاح! يمكنك تصفحه وإغلاقه عند الانتهاء.', 'success');
        } else {
            showAlert(data.message || 'فشل فتح المتصفح', 'error');
        }
    } catch (e) {
        showAlert('خطأ أثناء فتح المتصفح', 'error');
    }
}

// تفعيل أو تعطيل حساب
async function toggleBoosterAccount(accountId, enabled) {
    try {
        await fetch('/api/booster/toggle-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId, enabled })
        });
    } catch (e) {}
}

// حذف حساب
async function deleteBoosterAccount(accountId, accountName) {
    if (!confirm(`هل أنت متأكد من حذف الحساب "${accountName}"؟`)) return;
    try {
        const res = await fetch('/api/booster/delete-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId })
        });
        const data = await res.json();
        if (data.success) {
            showAlert('تم حذف الحساب بنجاح', 'success');
            loadBoosterUI();
        }
    } catch (e) {
        showAlert('تعذر حذف الحساب', 'error');
    }
}

// تحديث جنس الحساب (ذكر / أنثى) لمطابقة أسلوب التعليق والردود
async function updateBoosterAccountGender(accountId, gender) {
    try {
        const res = await fetch('/api/booster/update-gender', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId, gender })
        });
        const data = await res.json();
        if (data.success) {
            showAlert(`تم تحديث جنس الحساب إلى: ${gender === 'female' ? '👩 أنثى' : '👨 ذكر'}`, 'success');
            loadBoosterUI();
        } else {
            showAlert(data.message || 'تعذر تحديث جنس الحساب', 'error');
        }
    } catch (e) {
        showAlert('خطأ في الاتصال بالخادم لتحديث الجنس', 'error');
    }
}

// حفظ بنك التعليقات
const btnSaveComments = document.getElementById('btnSaveComments');
if (btnSaveComments) {
    btnSaveComments.addEventListener('click', async () => {
        const txt = document.getElementById('txtBoosterComments');
        if (!txt) return;
        const comments = txt.value.split('\n').map(l => l.trim()).filter(Boolean);
        try {
            const res = await fetch('/api/booster/comments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ comments })
            });
            const data = await res.json();
            if (data.success) {
                showAlert('تم حفظ بنك التعليقات بنجاح!', 'success');
                txt.dataset.userEdited = 'true';
                const countBadge = document.getElementById('commentsCountBadge');
                if (countBadge) countBadge.textContent = comments.length;
            }
        } catch (e) {
            showAlert('فشل حفظ التعليقات', 'error');
        }
    });
}

// فتح / إغلاق صندوق التعليقات
const btnToggleCommentsBox = document.getElementById('btnToggleCommentsBox');
const commentsAccordionBody = document.getElementById('commentsAccordionBody');
if (btnToggleCommentsBox && commentsAccordionBody) {
    btnToggleCommentsBox.addEventListener('click', () => {
        const isHidden = commentsAccordionBody.style.display === 'none';
        commentsAccordionBody.style.display = isHidden ? 'flex' : 'none';
        const icon = btnToggleCommentsBox.querySelector('.acc-toggle-icon');
        if (icon) icon.textContent = isHidden ? '▲' : '▼';
    });
}

// زر إضافة حساب جديد (Modal)
const btnOpenAddAccountModal = document.getElementById('btnOpenAddAccountModal');
const addAccountModal = document.getElementById('addAccountModal');
const btnCloseAddAccountModal = document.getElementById('btnCloseAddAccountModal');
const btnCancelAddAccount = document.getElementById('btnCancelAddAccount');
const btnConfirmAddAccount = document.getElementById('btnConfirmAddAccount');
const inputNewAccountName = document.getElementById('inputNewAccountName');
const addAccountLoader = document.getElementById('addAccountLoader');

if (btnOpenAddAccountModal && addAccountModal) {
    btnOpenAddAccountModal.addEventListener('click', () => {
        addAccountModal.style.display = 'flex';
        if (inputNewAccountName) {
            inputNewAccountName.value = '';
            inputNewAccountName.focus();
        }
        if (addAccountLoader) addAccountLoader.style.display = 'none';
        if (btnConfirmAddAccount) btnConfirmAddAccount.disabled = false;
    });
}

function closeAddAccountModal() {
    if (addAccountModal) addAccountModal.style.display = 'none';
}
if (btnCloseAddAccountModal) btnCloseAddAccountModal.addEventListener('click', closeAddAccountModal);
if (btnCancelAddAccount) btnCancelAddAccount.addEventListener('click', closeAddAccountModal);

if (btnConfirmAddAccount) {
    btnConfirmAddAccount.addEventListener('click', async () => {
        const name = (inputNewAccountName?.value || '').trim();
        if (!name) {
            showAlert('يرجى إدخال اسم تعريفي للحساب أولاً', 'warning');
            return;
        }

        if (addAccountLoader) addAccountLoader.style.display = 'flex';
        btnConfirmAddAccount.disabled = true;
        showAlert('🚀 جاري فتح متصفح Chrome الآن... يرجى تسجيل الدخول إلى فيسبوك.', 'info');

        try {
            const res = await fetch('/api/booster/add-account', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name })
            });
            const data = await res.json();
            if (data.success) {
                showAlert(`🎉 ${data.account?.name || 'تم تسجيل الحساب'}: تم حفظ الجلسة بنجاح للأبد!`, 'success');
                closeAddAccountModal();
                loadBoosterUI();
            } else {
                showAlert(data.message || 'تعذر تسجيل الحساب', 'error');
            }
        } catch (e) {
            showAlert('حدث خطأ أثناء فتح المتصفح', 'error');
        } finally {
            if (addAccountLoader) addAccountLoader.style.display = 'none';
            btnConfirmAddAccount.disabled = false;
        }
    });
}

// زر تحديث الحسابات يدوياً
const btnRefreshBoosterAccounts = document.getElementById('btnRefreshBoosterAccounts');
if (btnRefreshBoosterAccounts) {
    btnRefreshBoosterAccounts.addEventListener('click', () => {
        loadBoosterUI();
        showAlert('تم تحديث قائمة الحسابات', 'info');
    });
}

// زر فحص صلاحية الحسابات
const btnCheckAccountsHealth = document.getElementById('btnCheckAccountsHealth');
if (btnCheckAccountsHealth) {
    btnCheckAccountsHealth.addEventListener('click', async () => {
        btnCheckAccountsHealth.disabled = true;
        btnCheckAccountsHealth.textContent = '⏳ جاري الفحص...';
        showAlert('🩺 جاري فحص صلاحية جميع الجلسات في الخلفية...', 'info');

        try {
            const res = await fetch('/api/booster/check-health', { method: 'POST' });
            const data = await res.json();
            if (data && data.success) {
                renderBoosterAccounts(data.accounts || []);
                const activeCount = (data.results || []).filter(r => r.status === 'ACTIVE').length;
                showAlert(`🏁 اكتمل الفحص: ${activeCount} حساب نشط من أصل ${data.results.length}`, 'success');
            } else {
                showAlert(data.message || 'تعذر فحص الحسابات', 'error');
            }
        } catch (e) {
            showAlert('حدث خطأ أثناء فحص الحسابات', 'error');
        } finally {
            btnCheckAccountsHealth.disabled = false;
            btnCheckAccountsHealth.textContent = '🩺 فحص الصلاحية';
        }
    });
}

// مسح السجل
const btnClearBoosterLogs = document.getElementById('btnClearBoosterLogs');
if (btnClearBoosterLogs) {
    btnClearBoosterLogs.addEventListener('click', () => {
        const c = document.getElementById('boosterLogsContainer');
        if (c) c.innerHTML = '<div class="log-line info"><span class="log-msg">تم مسح السجل من الشاشة.</span></div>';
    });
}

// تغيير سويتش الاكتشاف التلقائي
const chkAutoBoostDaemon = document.getElementById('chkAutoBoostDaemon');
if (chkAutoBoostDaemon) {
    chkAutoBoostDaemon.addEventListener('change', async () => {
        try {
            await fetch('/api/booster/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    config: { autoBoostNewPosts: chkAutoBoostDaemon.checked }
                })
            });
            showAlert(chkAutoBoostDaemon.checked ? '✅ تم تفعيل الاكتشاف والتفاعل التلقائي مع البوستات المجدولة' : '⏸️ تم إيقاف الاكتشاف التلقائي مؤقتاً', 'info');
        } catch (e) {}
    });
}

// زر بدء التفاعل اليدوي
const btnStartBooster = document.getElementById('btnStartBooster');
if (btnStartBooster) {
    btnStartBooster.addEventListener('click', async () => {
        const txtUrl = document.getElementById('inputBoosterPostUrl');
        const urlsInput = (txtUrl?.value || '').trim();
        if (!urlsInput) {
            showAlert('يرجى وضع رابط منشور واحد على الأقل على فيسبوك', 'warning');
            txtUrl?.focus();
            return;
        }

        const doLike = document.getElementById('chkBoosterLike')?.checked !== false;
        const doComment = document.getElementById('chkBoosterComment')?.checked !== false;
        const useGroqAi = document.getElementById('chkBoosterGroqAi')?.checked !== false;
        const doShare = document.getElementById('chkBoosterShare')?.checked !== false;
        const randomizeTasks = document.getElementById('chkBoosterRandomizeTasks')?.checked !== false;
        const conversationThreads = document.getElementById('chkBoosterThreads')?.checked !== false;
        const isHeadless = !document.getElementById('chkBoosterHeadless')?.checked;
        const postContent = txtUrl.dataset.postContent || '';

        showAlert('🚀 جاري بدء عملية تعزيز المنشور بالحسابات المتعددة...', 'info');

        try {
            const res = await fetch('/api/booster/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    postUrls: urlsInput,
                    postContent,
                    useGroqAi,
                    doLike,
                    doComment,
                    doShare,
                    randomizeTasks,
                    conversationThreads,
                    isHeadless
                })
            });
            const data = await res.json();
            if (data.success) {
                showAlert('🎉 ' + data.message, 'success');
                pollBoosterStatus();
            } else {
                showAlert(data.message || 'تعذر بدء التفاعل', 'error');
            }
        } catch (e) {
            showAlert('خطأ في الاتصال بالخادم', 'error');
        }
    });
}

// زر إيقاف التفاعل
const btnStopBooster = document.getElementById('btnStopBooster');
if (btnStopBooster) {
    btnStopBooster.addEventListener('click', async () => {
        if (!confirm('هل تريد إيقاف عملية التفاعل الحالية فوراً؟')) return;
        try {
            const res = await fetch('/api/booster/stop', { method: 'POST' });
            const data = await res.json();
            if (data.success) {
                showAlert('🛑 تم إيقاف العملية', 'warning');
                pollBoosterStatus();
            }
        } catch (e) {}
    });
}

window.openBoosterAccountBrowser = openBoosterAccountBrowser;
window.toggleBoosterAccount = toggleBoosterAccount;
window.deleteBoosterAccount = deleteBoosterAccount;
window.updateBoosterAccountGender = updateBoosterAccountGender;
window.loadBoosterUI = loadBoosterUI;

// =========================================================================
// 💻 دوال إدارة برنامج الكمبيوتر المكتبي للمشترك (SaaS Desktop Agent UI)
// =========================================================================

let agentStatusInterval = null;

async function initClientAgentSync() {
    if (!currentAuthUser) return;
    const keyInput = document.getElementById('inputClientAgentKey');
    if (!keyInput) return;

    try {
        // 1. جلب أو توليد مفتاح الربط الخاص بالمشترك
        const res = await fetch('/api/agent/get-or-create-key', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: currentAuthUser.id })
        });
        const data = await res.json();
        if (data.success && data.agentKey) {
            keyInput.value = data.agentKey;
        }

        // 2. فحص حالة اتصال جهاز العميل وتحديث الشارة
        await refreshClientAgentStatus();

        if (agentStatusInterval) clearInterval(agentStatusInterval);
        agentStatusInterval = setInterval(refreshClientAgentStatus, 15000);
    } catch (e) {
        console.warn('Agent sync init note:', e);
    }
}

async function refreshClientAgentStatus() {
    if (!currentAuthUser) return;
    const badge = document.getElementById('agentOnlineBadge');
    const text = document.getElementById('agentOnlineText');
    const stats = document.getElementById('agentStatsText');
    if (!badge || !text) return;

    try {
        const res = await fetch(`/api/agent/status-summary?userId=${encodeURIComponent(currentAuthUser.id)}`);
        const data = await res.json();

        if (data.success && data.online) {
            badge.className = 'agent-status-badge online';
            text.textContent = 'متصل ونشط الآن 🟢 (اللابتوب جاهز)';
            if (stats) stats.textContent = `${data.accountsCount || 0} حسابات مربوطة`;
        } else {
            badge.className = 'agent-status-badge offline';
            text.textContent = 'البرنامج غير متصل بالكمبيوتر 🔴';
            if (stats) stats.textContent = 'مغلق على جهازك';
        }
    } catch (e) {}
}

function copyClientAgentKey() {
    const keyInput = document.getElementById('inputClientAgentKey');
    if (!keyInput || !keyInput.value || keyInput.value.includes('جاري')) return;

    navigator.clipboard.writeText(keyInput.value).then(() => {
        showAlert('📋 تم نسخ مفتاح الربط بنجاح!', 'success');
    }).catch(() => {
        keyInput.select();
        document.execCommand('copy');
        showAlert('📋 تم نسخ مفتاح الربط!', 'success');
    });
}

async function regenerateClientAgentKey() {
    if (!currentAuthUser) return;
    if (!confirm('هل أنت متأكد من رغبتك في تجديد مفتاح الربط؟ ستحتاج إلى تحديث المفتاح في ملف إعدادات البوت على جهازك.')) return;

    try {
        const keyInput = document.getElementById('inputClientAgentKey');
        if (keyInput) keyInput.value = 'جاري التوليد...';

        const res = await fetch('/api/agent/get-or-create-key', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: currentAuthUser.id, forceNew: true })
        });
        const data = await res.json();
        if (data.success && data.agentKey) {
            if (keyInput) keyInput.value = data.agentKey;
            showAlert('✨ تم توليد مفتاح ربط جديد بنجاح!', 'success');
        }
    } catch (e) {
        showAlert('حدث خطأ أثناء تجديد المفتاح', 'error');
    }
}

function downloadClientAgentPack() {
    if (!currentAuthUser) {
        showAlert('يرجى تسجيل الدخول أولاً لتحميل حزمة البوت الخاصة بك', 'warning');
        return;
    }
    showAlert('⏳ جاري تجهيز وتحميل حزمة البوت المخصصة لحسابك...', 'info');
    window.location.href = `/api/agent/download-client-pack?userId=${encodeURIComponent(currentAuthUser.id)}`;
}

window.initClientAgentSync = initClientAgentSync;
window.refreshClientAgentStatus = refreshClientAgentStatus;
window.copyClientAgentKey = copyClientAgentKey;
window.regenerateClientAgentKey = regenerateClientAgentKey;
window.downloadClientAgentPack = downloadClientAgentPack;






