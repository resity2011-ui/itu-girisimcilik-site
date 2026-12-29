'use strict';

// Başvuru kayıtlarını Supabase Data API üzerinden saklar. Yalnızca sunucuda çalışır; gizli anahtar tarayıcıya gitmez.
const TABLE = 'girisimcilik_applications';
const PAGE = 500;

function createSupabaseStore(url, secretKey) {
  if (!url || !secretKey) return null;
  const endpoint = `${url.replace(/\/+$/, '')}/rest/v1/${TABLE}`;

  async function request(method, query, { body, prefer } = {}) {
    const headers = { apikey: secretKey, 'Content-Type': 'application/json' };
    // Legacy service_role keys are JWTs and also go in Authorization; new sb_secret keys must not.
    if (secretKey.startsWith('eyJ')) headers.Authorization = `Bearer ${secretKey}`;
    if (prefer) headers.Prefer = prefer;
    const response = await fetch(`${endpoint}${query ? `?${new URLSearchParams(query)}` : ''}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000)
    });
    const text = await response.text();
    if (!response.ok) {
      let code = '';
      try { code = JSON.parse(text).code || ''; } catch {}
      throw new Error(`Supabase ${method} ${response.status} ${code}`.trim());
    }
    return text ? JSON.parse(text) : null;
  }

  return {
    async list() {
      const rows = [];
      for (;;) {
        const page = await request('GET', { select: '*', order: 'created_at.desc,id.asc', limit: PAGE, offset: rows.length });
        if (!page.length) return rows;
        rows.push(...page);
      }
    },
    insert: row => request('POST', null, { body: row, prefer: 'return=minimal' }),
    async setStatus(id, status, updatedAt) {
      const rows = await request('PATCH', { id: `eq.${id}`, select: 'id' }, { body: { status, updated_at: updatedAt }, prefer: 'return=representation' });
      return rows.length > 0;
    },
    async remove(id) {
      const rows = await request('DELETE', { id: `eq.${id}`, select: 'id' }, { prefer: 'return=representation' });
      return rows.length > 0;
    },
    async removeEvent(event) {
      const rows = await request('DELETE', { event: `eq.${event}`, select: 'id' }, { prefer: 'return=representation' });
      return rows.length;
    }
  };
}

module.exports = { createSupabaseStore };
