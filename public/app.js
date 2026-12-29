(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const form = $('#event-application-form');
  const submitButton = $('#application-submit');
  const statusLine = $('#application-status');
  const successPanel = $('#application-success');
  const successMessage = $('#application-success-message');
  const newApplicationButton = $('#new-application');
  const individualMembers = $('#individual-members');
  const delegationMembers = $('#delegation-members');
  const individualMode = $('#individual-mode');
  const delegationMode = $('#delegation-mode');
  const motivation = $('#app-motivation');
  const wordCount = $('#motivation-word-count');
  const memberTemplate = $('#member-template');
  const MAX_DELEGATION_MEMBERS = 30;
  const MIN_MOTIVATION_WORDS = 200;
  const schoolSearchState = new WeakMap();
  let applicationSettings = null;
  let memberSequence = 0;

  function countWords(value) {
    const trimmed = String(value || '').trim();
    return trimmed ? trimmed.split(/\s+/u).length : 0;
  }

  function formatPhone(value) {
    const raw = String(value || '').trim();
    const digits = raw.replace(/\D/g, '');
    if (!digits) return '';
    if (raw.startsWith('+') || raw.startsWith('00')) {
      const international = raw.startsWith('00') ? digits.slice(2) : digits;
      if (international.startsWith('90')) {
        return `+90 ${international.slice(2, 5)} ${international.slice(5, 8)} ${international.slice(8, 10)} ${international.slice(10, 12)}`.trim();
      }
      return `+${international.slice(0, 3)} ${international.slice(3, 6)} ${international.slice(6, 9)} ${international.slice(9, 12)} ${international.slice(12, 15)}`.trim();
    }
    let national = digits;
    if (national.startsWith('90') && national.length > 10) national = `0${national.slice(2)}`;
    if (national.length === 10 && /^[2-5]/.test(national)) national = `0${national}`;
    national = national.slice(0, 11);
    return `${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7, 9)} ${national.slice(9, 11)}`.trim();
  }

  function validPhone(value) {
    const raw = String(value || '').trim();
    const digits = raw.replace(/\D/g, '');
    if (raw.startsWith('+') || raw.startsWith('00')) {
      const international = raw.startsWith('00') ? digits.slice(2) : digits;
      if (international.startsWith('90')) return /^90[2-5]\d{9}$/.test(international);
      return /^[1-9]\d{7,14}$/.test(international);
    }
    let national = digits;
    if (national.length === 10 && /^[2-5]/.test(national)) national = `0${national}`;
    return /^0[2-5]\d{9}$/.test(national);
  }

  function attachSchoolSearch(wrap) {
    const input = $('[data-school-input]', wrap);
    const results = $('[data-school-results]', wrap);
    if (!input || !results || schoolSearchState.has(input)) return;
    const state = { timer: null, controller: null, active: -1 };
    schoolSearchState.set(input, state);

    const close = () => {
      clearTimeout(state.timer);
      state.controller?.abort(); state.controller = null;
      results.hidden = true; results.replaceChildren();
      wrap.classList.remove('is-open');
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      state.active = -1;
    };
    const selectSchool = value => {
      if (!value) return;
      input.value = value;
      input.setCustomValidity('');
      close();
    };
    const showMessage = (title, detail = 'Okul adını elle yazabilirsin.') => {
      results.replaceChildren();
      const box = document.createElement('div'); box.className = 'school-empty-state';
      const strong = document.createElement('strong'); strong.textContent = title;
      const small = document.createElement('span'); small.textContent = detail;
      box.append(strong, small); results.append(box);
      results.hidden = false; wrap.classList.add('is-open'); input.setAttribute('aria-expanded', 'true');
    };
    const render = schools => {
      results.replaceChildren();
      if (!Array.isArray(schools) || !schools.length) return showMessage('Eşleşen okul bulunamadı');
      const heading = document.createElement('div'); heading.className = 'school-results-topbar';
      const label = document.createElement('span'); label.textContent = 'Okul seçenekleri';
      const count = document.createElement('span'); count.className = 'school-results-count'; count.textContent = `${schools.length} sonuç`;
      heading.append(label, count); results.append(heading);
      const list = document.createElement('div'); list.className = 'school-results-list';
      schools.slice(0, 20).forEach((school, index) => {
        const option = document.createElement('button'); option.type = 'button'; option.className = 'school-result-option';
        option.id = `school-option-${memberSequence}-${index}`; option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
        const copy = document.createElement('span'); copy.className = 'school-result-copy';
        const name = document.createElement('strong'); name.textContent = school.label || school.name || '';
        const meta = document.createElement('small'); meta.textContent = [school.district, school.province].filter(Boolean).join(', ');
        copy.append(name, meta); option.append(copy);
        option.addEventListener('pointerdown', event => event.preventDefault());
        option.addEventListener('click', () => selectSchool(school.label || school.name || ''));
        list.append(option);
      });
      results.append(list); results.hidden = false; wrap.classList.add('is-open'); input.setAttribute('aria-expanded', 'true'); state.active = -1;
    };

    input.addEventListener('input', () => {
      clearTimeout(state.timer); state.controller?.abort(); input.setCustomValidity('');
      const query = input.value.trim();
      if (query.length < 2) { close(); return; }
      results.hidden = false; wrap.classList.add('is-open'); input.setAttribute('aria-expanded', 'true');
      const existing = results.querySelector('.school-results-list');
      if (!existing) showMessage('Okullar aranıyor…', 'Yerel okul listesinde aranıyor.');
      state.timer = setTimeout(async () => {
        const controller = new AbortController(); state.controller = controller;
        try {
          const response = await fetch(`/api/schools?q=${encodeURIComponent(query)}`, { cache: 'no-store', signal: controller.signal });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(payload.error || 'Okul listesi açılamadı.');
          if (input.value.trim() === query) render(payload.schools || []);
        } catch (error) {
          if (error.name !== 'AbortError' && input.value.trim() === query) showMessage('Okul listesi açılamadı');
        }
      }, 180);
    });
    input.addEventListener('keydown', event => {
      const options = [...results.querySelectorAll('[role="option"]')];
      if (event.key === 'ArrowDown' && !results.hidden && options.length) {
        event.preventDefault(); state.active = (state.active + 1) % options.length;
      } else if (event.key === 'ArrowUp' && !results.hidden && options.length) {
        event.preventDefault(); state.active = (state.active - 1 + options.length) % options.length;
      } else if (event.key === 'Enter' && !results.hidden && options.length) {
        event.preventDefault(); options[state.active >= 0 ? state.active : 0]?.click();
      } else if (event.key === 'Escape') close();
      options.forEach((option, index) => {
        const active = index === state.active; option.classList.toggle('is-active', active); option.setAttribute('aria-selected', String(active));
      });
    });
    input.addEventListener('blur', () => setTimeout(() => { if (!wrap.contains(document.activeElement)) close(); }, 120));
    wrap.addEventListener('focusout', () => setTimeout(() => { if (!wrap.contains(document.activeElement)) close(); }, 120));
  }

  function createMemberCard(index, delegation = false) {
    const fragment = memberTemplate.content.cloneNode(true);
    const card = $('.member-card', fragment);
    const title = $('[data-member-title]', card);
    title.textContent = delegation ? memberTitle(index) : 'Katılımcı bilgileri';
    if (delegation) {
      $('[data-member-field="firstName"]', card).placeholder = 'Üyenin ismi';
      $('[data-member-field="lastName"]', card).placeholder = 'Üyenin soy ismi';
      // The browser would fill every member with the applicant's own details.
      $$('[autocomplete]', card).forEach(control => control.setAttribute('autocomplete', 'off'));
    }
    const remove = $('[data-remove-member]', card);
    remove.hidden = !delegation;
    remove.addEventListener('click', () => {
      card.remove(); renumberMembers();
    });
    const special = $('[data-member-field="specialCondition"]', card);
    const consentWrap = $('[data-health-consent-wrap]', card);
    const consent = $('[data-member-field="specialConditionConsent"]', card);
    special.addEventListener('input', () => {
      const hasDetails = special.value.trim().length > 0 && !/^yok[.!]?$/i.test(special.value.trim());
      consentWrap.hidden = !hasDetails;
      if (!hasDetails) consent.checked = false;
    });
    attachSchoolSearch($('[data-school-search-wrap]', card));
    return card;
  }

  function memberTitle(number) {
    return number === 1 ? '1. üye: delegasyon sorumlusu' : `${number}. üye`;
  }

  function updateDelegationTotal() {
    const target = $('#delegation-total');
    const fee = applicationSettings?.feesPerPerson?.delegation;
    if (!target || !fee) return;
    const count = $$('.member-card', delegationMembers).length;
    target.textContent = `${count} kişi × ${fee} TL = ${(count * fee).toLocaleString('tr-TR')} TL`;
  }

  function renumberMembers() {
    const cards = $$('.member-card', delegationMembers);
    cards.forEach((card, index) => {
      $('[data-member-title]', card).textContent = memberTitle(index + 1);
      $('[data-remove-member]', card).disabled = index === 0 || cards.length <= 2;
    });
    $('#add-delegation-member').disabled = cards.length >= MAX_DELEGATION_MEMBERS;
    updateDelegationTotal();
  }

  function addDelegationMember() {
    const count = $$('.member-card', delegationMembers).length;
    if (count >= MAX_DELEGATION_MEMBERS) return;
    memberSequence += 1;
    const card = createMemberCard(count + 1, true);
    $$('input, select, textarea', card).forEach(control => { control.disabled = delegationMode.hidden; });
    delegationMembers.append(card);
    renumberMembers();
  }

  if (individualMembers && delegationMembers) {
    memberSequence += 1;
    individualMembers.append(createMemberCard(1, false));
    addDelegationMember(); addDelegationMember();
    $('#add-delegation-member')?.addEventListener('click', addDelegationMember);
  }

  function setApplicationType(type) {
    const isDelegation = type === 'delegation';
    individualMode.hidden = isDelegation;
    delegationMode.hidden = !isDelegation;
    $$('input, select, textarea', individualMode).forEach(control => { control.disabled = isDelegation; });
    $$('input, select, textarea', delegationMode).forEach(control => { control.disabled = !isDelegation; });
    $$('input[name="applicationType"]').forEach(input => { input.checked = input.value === type; });
    $('#form-title').textContent = isDelegation ? 'Delegasyon başvuru formu' : 'Bireysel başvuru formu';
    $('#form-lead').textContent = isDelegation
      ? 'Grubun adına tek form doldur. Bütün üyeleri buraya ekle.'
      : 'Kendi adına başvuruyorsan bu formu doldur.';
    $('#guardian-text').textContent = isDelegation
      ? 'Delegasyondaki 18 yaşından küçük her üyenin başvurusunun, veli veya yasal temsilcisinin bilgisi ve gerekli izni dâhilinde yapıldığını beyan ederim.'
      : '18 yaşından küçüksem, başvurumun veli veya yasal temsilcimin bilgisi ve gerekli izni dâhilinde yapıldığını beyan ederim.';
  }
  $$('input[name="applicationType"]').forEach(input => input.addEventListener('change', () => setApplicationType(input.value)));
  setApplicationType('individual');

  // Each form has its own address, so it can be shared as a link.
  const typeByHash = { '#bireysel-basvuru': 'individual', '#delegasyon-basvurusu': 'delegation' };
  const openFormFromHash = hash => { if (typeByHash[hash]) setApplicationType(typeByHash[hash]); };
  $$('a[href^="#"]').forEach(link => link.addEventListener('click', () => openFormFromHash(link.hash)));
  addEventListener('hashchange', () => openFormFromHash(location.hash));
  openFormFromHash(location.hash);

  form?.addEventListener('input', event => {
    const target = event.target;
    if (target.matches('[data-phone]')) {
      const before = target.value; const formatted = formatPhone(before);
      if (before !== formatted) {
        const atEnd = target.selectionStart === before.length;
        target.value = formatted;
        if (atEnd) target.setSelectionRange(formatted.length, formatted.length);
      }
      target.setCustomValidity('');
    }
    if (target === motivation) {
      const words = countWords(motivation.value);
      wordCount.textContent = `${words} / ${MIN_MOTIVATION_WORDS} kelime`;
      wordCount.classList.toggle('is-complete', words >= MIN_MOTIVATION_WORDS);
      if (words >= MIN_MOTIVATION_WORDS) motivation.setCustomValidity('');
    }
  });

  function validateClient() {
    const words = countWords(motivation.value);
    // Set every message first; reportValidity then stops at the topmost problem.
    motivation.setCustomValidity(words && words < MIN_MOTIVATION_WORDS
      ? `Motivasyon mektubu en az ${MIN_MOTIVATION_WORDS} kelime olmalı. Şu anda ${words} kelime var.` : '');
    const type = $('input[name="applicationType"]:checked')?.value || 'individual';
    const cards = type === 'delegation' ? $$('.member-card', delegationMembers) : $$('.member-card', individualMembers);
    if (type === 'delegation' && cards.length < 2) {
      statusLine.textContent = 'Delegasyon başvurusu için en az iki üye eklemelisin.';
      statusLine.classList.add('is-error'); return false;
    }
    for (const card of cards) {
      const phone = $('[data-member-field="phone"]', card);
      phone.setCustomValidity(phone.value.trim() && !validPhone(phone.value)
        ? 'Telefon numarasını kontrol et. Örnek: 0555 123 45 67' : '');
      const special = $('[data-member-field="specialCondition"]', card);
      const consent = $('[data-member-field="specialConditionConsent"]', card);
      const needsConsent = special.value.trim() && !/^yok[.!]?$/i.test(special.value.trim()) && !consent.checked;
      consent.setCustomValidity(needsConsent ? 'Bu bilgi için ayrı açık rıza gerekli.' : '');
    }
    return form.reportValidity();
  }

  async function loadApplicationSettings() {
    const status = $('#application-open-status');
    try {
      const response = await fetch('/api/application-settings', { cache: 'no-store' });
      const data = await response.json();
      applicationSettings = data;
      const open = data.technicallyEnabled && data.isOpen;
      submitButton.disabled = !open;
      if (!data.technicallyEnabled) {
        status.textContent = 'Başvuru sistemi şu anda hazır değil.';
        submitButton.textContent = 'Başvuru sistemi kapalı';
      } else if (!data.isOpen) {
        status.textContent = 'Başvurular 10 Ocak 2027’de açılıyor.';
        submitButton.textContent = 'Başvurular 10 Ocak’ta açılıyor';
      } else {
        status.textContent = `${data.phaseLabel} açık.`;
        submitButton.textContent = 'Başvuruyu gönder';
      }
      $$('[data-fee]').forEach(node => { node.textContent = data.feesPerPerson[node.dataset.fee]; });
      updateDelegationTotal();
    } catch {
      submitButton.disabled = true;
      status.textContent = 'Başvuru bilgileri şu anda alınamıyor. Lütfen daha sonra tekrar dene.';
      submitButton.textContent = 'Başvuru bilgisi alınamadı';
    }
  }

  form?.addEventListener('submit', async event => {
    event.preventDefault();
    statusLine.textContent = ''; statusLine.classList.remove('is-error');
    if (!validateClient()) return;
    const type = $('input[name="applicationType"]:checked')?.value || 'individual';
    const cards = type === 'delegation' ? $$('.member-card', delegationMembers) : $$('.member-card', individualMembers);
    const members = cards.map(card => {
      const value = key => $(`[data-member-field="${key}"]`, card);
      return {
        firstName: value('firstName').value.trim(),
        lastName: value('lastName').value.trim(),
        school: value('school').value.trim(),
        grade: value('grade').value,
        phone: value('phone').value.trim(),
        email: value('email').value.trim(),
        specialCondition: value('specialCondition').value.trim(),
        specialConditionConsent: value('specialConditionConsent').checked
      };
    });
    const payload = {
      event: 'mindon',
      applicationType: type,
      delegationName: type === 'delegation' ? $('#app-delegation-name').value.trim() : '',
      members,
      experience: $('#app-experience').value.trim(),
      motivationLetter: motivation.value.trim(),
      prExpectations: $('#app-pr-expectations').value.trim(),
      guardianProcessAcknowledged: $('#app-guardian-ack').checked,
      privacyNoticeAcknowledged: $('#app-privacy-ack').checked,
      website: $('#app-website').value
    };
    submitButton.disabled = true; submitButton.textContent = 'Başvurun gönderiliyor…';
    try {
      const response = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error((result.fields && Object.values(result.fields).join(' ')) || result.error || 'Başvurun gönderilemedi. Bilgilerini kontrol edip tekrar dene.');
      }
      form.hidden = true; successPanel.hidden = false;
      successMessage.textContent = result.message || 'Başvurun alındı. Sonuçlar e-posta yoluyla bildirilecek.';
      successPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      statusLine.textContent = error.message; statusLine.classList.add('is-error');
    } finally {
      await loadApplicationSettings();
    }
  });

  newApplicationButton?.addEventListener('click', () => {
    form.reset();
    wordCount.textContent = `0 / ${MIN_MOTIVATION_WORDS} kelime`; wordCount.classList.remove('is-complete');
    statusLine.textContent = ''; statusLine.classList.remove('is-error');
    individualMembers.replaceChildren();
    delegationMembers.replaceChildren();
    memberSequence += 1; individualMembers.append(createMemberCard(1, false));
    addDelegationMember(); addDelegationMember();
    setApplicationType('individual');
    form.hidden = false; successPanel.hidden = true;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    loadApplicationSettings();
  });

  async function loadLeadership() {
    const target = $('#leadership-grid');
    if (!target) return;
    try {
      const statusResponse = await fetch('/api/site-status', { cache: 'no-store' });
      const status = await statusResponse.json();
      if (!status.publicRosterEnabled) return;
      const response = await fetch('/api/public-roster', { cache: 'no-store' });
      if (!response.ok) return;
      const roster = await response.json();
      target.replaceChildren();
      // Club leads get the larger cards; the board follows in its own row.
      const boardRole = 'Yönetim Kurulu Üyesi';
      const people = (roster.leadership || []).filter(person => !/\|/u.test(person.name));
      const leads = people.filter(person => person.role !== boardRole);
      const board = people.filter(person => person.role === boardRole);
      const list = (className, items) => {
        const ul = document.createElement('ul'); ul.className = className;
        items.forEach(person => {
          const item = document.createElement('li'); item.className = 'person glow';
          const mark = document.createElement('span'); mark.className = 'person-mark'; mark.setAttribute('aria-hidden', 'true');
          mark.textContent = person.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('tr-TR');
          const name = document.createElement('strong'); name.textContent = person.name;
          const role = document.createElement('span'); role.className = 'person-role'; role.textContent = person.role;
          item.append(mark, name, role); ul.append(item);
        });
        return ul;
      };
      if (leads.length) target.append(list('roster-leads', leads));
      if (board.length) {
        const heading = document.createElement('h3'); heading.className = 'roster-title'; heading.textContent = 'Yönetim Kurulu';
        target.append(heading, list('roster-board', board));
      }
      const notice = $('#public-roster-notice');
      if (notice) notice.hidden = true;
    } catch { /* Keep the simple page usable if the optional roster is unavailable. */ }
  }

  // Local image files are used; a missing optional gallery image is hidden rather than replaced with an old building.
  $$('[data-campus-photo] img').forEach(img => {
    const hideFailed = () => img.closest('figure')?.remove();
    img.addEventListener('error', hideFailed, { once: true });
    if (img.complete && img.naturalWidth === 0) hideFailed();
  });
  $$('.menu-toggle').forEach(button => button.addEventListener('click', () => {
    const nav = $('#main-nav'); const open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(open)); nav?.classList.toggle('is-open', open);
    button.setAttribute('aria-label', open ? 'Menüyü kapat' : 'Menüyü aç');
  }));
  $$('#main-nav a').forEach(link => link.addEventListener('click', () => {
    $('#main-nav')?.classList.remove('is-open'); $('.menu-toggle')?.setAttribute('aria-expanded', 'false');
    $('.menu-toggle')?.setAttribute('aria-label', 'Menüyü aç');
  }));
  $('#year').textContent = new Date().getFullYear();
  loadLeadership();
  loadApplicationSettings();
})();
