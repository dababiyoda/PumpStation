import { PLACES, act, auth, avatar, btn, confirm, deviceKey, empty, facts, field, form, go, h, icon, link, page, refresh, section, sheet, state, store, t, tag, toast, until, view, when, who } from '../kit.js';
import { links, restart, signOut } from '../app.js';

const passkeys = () => !!globalThis.PublicKeyCredential;
const label = () => (/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : t('Computer', 'Computadora'));
const langButton = () => btn(state.lang === 'es' ? 'English' : 'Español', () => (store('lang', state.lang === 'es' ? 'en' : 'es'), (state.lang = store('lang')), restart()), { ic: 'languages', kind: 'text' });
const device = async (shared) => (store('shared', shared ? true : null), { device: await deviceKey(shared), label: label(), shared: !!shared });

function enter({ next } = {}) {
  const back = next && !next.startsWith('enter') ? next : 'near';
  const done = async (r) => (r.mode === 'recovered' ? toast(t('You are back in. Sending money opens again in 24 hours.', 'Ya entraste. Enviar dinero se habilita en 24 horas.')) : null, restart(back));
  const shared = field('shared', t('This is a shared or borrowed phone', 'Este teléfono es compartido o prestado'), { type: 'check', hint: t('Signs you out after 30 minutes and saves nothing here.', 'Cierra la sesión a los 30 minutos y no guarda nada aquí.') });
  const joinForm = form(
    [
      field('name', t('Your name', 'Tu nombre'), { required: true, maxlength: 60, autocomplete: 'name' }),
      field('handle', t('Username', 'Usuario'), { required: true, maxlength: 24, autocapitalize: 'none', spellcheck: 'false', autocomplete: 'username', hint: t('Lowercase letters, numbers and _', 'Minúsculas, números y _') }),
      h('details', h('summary', t('Use a passphrase instead of a passkey', 'Usar una frase en vez de una llave de acceso')), field('passphrase', t('Passphrase', 'Frase de acceso'), { type: 'password', minlength: 12, autocomplete: 'new-password', hint: t('Four ordinary words are strong and easy to remember.', 'Cuatro palabras comunes son seguras y fáciles de recordar.') })),
    ],
    t('Create account', 'Crear cuenta'),
    async (f, el) => {
      const pass = f.passphrase;
      const base = { handle: (f.handle ?? '').toLowerCase(), name: f.name, lang: state.lang };
      if (pass || !passkeys()) {
        if (!pass) {
          el.querySelector('details').open = true;
          throw Object.assign(new Error('This browser has no passkeys. Choose a passphrase.'), { es: 'Este navegador no tiene llaves de acceso. Elige una frase.' });
        }
        return done(await auth('signup', { ...base, passphrase: pass, ...(await device(false)) }));
      }
      const s = await auth('passkey-start', base);
      const { startRegistration } = await import('/vendor/webauthn/index.js');
      const response = await startRegistration({ optionsJSON: s.options }).catch(() => {
        el.querySelector('details').open = true;
        throw Object.assign(new Error('The passkey was not created. Try again, or choose a passphrase.'), { es: 'No se creó la llave. Intenta otra vez o elige una frase.' });
      });
      return done(await auth('passkey-finish', { ticket: s.ticket, response, ...(await device(false)) }));
    }
  );
  const loginForm = form(
    [field('handle', t('Username', 'Usuario'), { required: true, autocapitalize: 'none', autocomplete: 'username' }), field('passphrase', t('Passphrase', 'Frase de acceso'), { type: 'password', required: true, autocomplete: 'current-password' }), shared],
    t('Sign in', 'Entrar'),
    async (f) => done(await auth('login', { handle: f.handle.toLowerCase(), passphrase: f.passphrase, ...(await device(f.shared)) }))
  );
  const useKey = async () => {
    const s = await auth('passkey-login-start');
    const { startAuthentication } = await import('/vendor/webauthn/index.js');
    const response = await startAuthentication({ optionsJSON: s.options }).catch(() => {
      throw Object.assign(new Error('No passkey was used.'), { es: 'No se usó ninguna llave.' });
    });
    return done(await auth('passkey-login', { ticket: s.ticket, response, ...(await device(false)) }));
  };
  const recover = () =>
    sheet(t('Lost your phone or passphrase?', '¿Perdiste el teléfono o la frase?'), (close) => [
      h('p', t('Use one of the recovery codes you saved. Every other device is signed out. Sending money opens again after 24 hours.', 'Usa uno de los códigos de recuperación que guardaste. Se cierra la sesión en los demás dispositivos. Enviar dinero se habilita después de 24 horas.')),
      form([field('handle', t('Username', 'Usuario'), { required: true, autocapitalize: 'none' }), field('code', t('Recovery code', 'Código de recuperación'), { required: true, autocapitalize: 'characters', autocomplete: 'off' }), field('passphrase', t('New passphrase', 'Nueva frase'), { type: 'password', required: true, minlength: 12, autocomplete: 'new-password' })], t('Recover my account', 'Recuperar mi cuenta'), async (f) => {
        const r = await auth('recover-code', { ...f, ...(await device(false)) });
        close();
        await done(r);
      }),
      h('details', h('summary', t('No codes? Ask your trusted contacts', '¿Sin códigos? Pide ayuda a tus contactos de confianza')), h('p', t('Two of them must approve, and you wait 24 hours. Anyone still signed in to your account can cancel.', 'Dos deben aprobar y esperas 24 horas. Cualquiera con tu sesión abierta puede cancelar.')), contactRecovery(close, done)),
    ]);
  return page(
    t('Come in', 'Entra'),
    h('div.enter', h('section.panel', h('h2', t('New here', 'Soy nuevo')), h('p.muted', t('You can start with no bank account, no résumé and no crypto.', 'Puedes empezar sin cuenta de banco, sin hoja de vida y sin cripto.')), joinForm), h('section.panel', h('h2', t('I have an account', 'Ya tengo cuenta')), passkeys() ? btn(t('Use my passkey', 'Usar mi llave de acceso'), useKey, { ic: 'fingerprint-pattern', kind: 'primary wide' }) : null, loginForm, btn(t('I lost my phone', 'Perdí mi teléfono'), recover, { kind: 'text' }))),
    h('p.foot', langButton(), link(t('Look around first', 'Mirar primero'), 'near'))
  );
}
function contactRecovery(close, done) {
  const saved = store('claim');
  if (saved)
    return h('div', h('p', t('You asked for help. After two contacts approve and 24 hours pass, finish here.', 'Pediste ayuda. Cuando dos contactos aprueben y pasen 24 horas, termina aquí.')), btn(t('Finish recovery', 'Terminar'), async () => {
      const r = await auth('recover-finish', { claim: saved, ...(await device(false)) });
      store('claim', null);
      close();
      await done(r);
    }, { kind: 'primary' }));
  return form([field('handle', t('Username', 'Usuario'), { required: true, autocapitalize: 'none' }), field('passphrase', t('New passphrase', 'Nueva frase'), { type: 'password', required: true, minlength: 12 })], t('Ask my contacts', 'Pedir ayuda'), async (f) => {
    const r = await auth('recover-ask', f);
    store('claim', r.claim);
    close();
    toast(t('If that account has trusted contacts, they were asked. Come back here in 24 hours.', 'Si esa cuenta tiene contactos de confianza, ya se les avisó. Vuelve en 24 horas.'));
  });
}

async function you() {
  const { me, roles, orgs, mode, fullAt, unread } = state.me;
  const act2 = (id) => ((state.as = id), refresh(), toast(id ? t('Now acting for that organization.', 'Ahora actúas por esa organización.') : t('Acting for yourself.', 'Actúas por ti.')));
  const row = (ic, label, to, extra) => h('a.item', { href: '#' + to }, icon(ic), h('span', label), extra ?? '', icon('chevron-right'));
  return page(
    me.name,
    h('div.me', avatar(me), h('div', h('p', '@' + me.handle + (me.area ? ' · ' + me.area : '')), me.about && h('p.muted', me.about)), btn(t('Edit', 'Editar'), editMe, { kind: 'small' })),
    mode !== 'full' && h('p.note', icon('shield'), mode === 'shared' ? t('Shared phone: you are signed out after 30 minutes. Money needs a fresh check each time.', 'Teléfono compartido: la sesión se cierra a los 30 minutos. El dinero pide confirmar cada vez.') : t(`Just recovered. Sending money opens again ${until(fullAt)}. Work, appeals and export are open.`, `Cuenta recuperada. Enviar dinero se habilita ${until(fullAt)}. Trabajar, apelar y exportar están abiertos.`)),
    h('div.list', row('bell', t('Updates', 'Novedades'), 'notices', unread ? tag(String(unread), 'hot') : ''), ...links.filter((l) => !l.when || l.when(state.me)).map((l) => row(l.icon, t(l.en, l.es), l.to)), row('shield-check', t('Security and recovery', 'Seguridad y recuperación'), 'security'), roles.length ? row('scale', t('Operator and reviewer desk', 'Mesa de operación y revisión'), 'desk') : ''),
    section(
      t('Organizations and households', 'Organizaciones y hogares'),
      h('div.list', h('button.item', { type: 'button', onclick: () => act2(null), 'aria-pressed': !state.as }, icon('user'), h('span', t('Just me', 'Solo yo')), !state.as ? tag(t('Acting now', 'Activo'), 'good') : ''), orgs.map((o) => (o.joined ? h('button.item', { type: 'button', onclick: () => act2(o.id), 'aria-pressed': state.as === o.id }, icon('store'), h('span', o.name, h('small', o.title + ' · ' + o.scopes.join(', '))), state.as === o.id ? tag(t('Acting now', 'Activo'), 'good') : '') : h('div.item', icon('mail'), h('span', o.name, h('small', t(`Invited you as ${o.title}`, `Te invitó como ${o.title}`))), btn(t('Join', 'Unirme'), async () => (await act('org.join', { org: o.id }, { as: null }), refresh()), { kind: 'small primary' }))))),
      h('div.actions', btn(t('Start a business or household', 'Crear negocio u hogar'), newOrg, { ic: 'plus' }), state.as ? btn(t('People and permissions', 'Personas y permisos'), () => staff(state.as), { ic: 'users' }) : '')
    ),
    h('p.foot', langButton(), btn(t('Download everything about me', 'Descargar todo lo mío'), exportMe, { ic: 'download', kind: 'text' }), btn(t('Sign out', 'Cerrar sesión'), signOut, { ic: 'log-out', kind: 'text' }))
  );
}
async function exportMe() {
  const data = await view('me.export', {}, null);
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })), download: `pumpstation-${state.me.me.handle}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const editMe = () =>
  sheet(t('Your profile', 'Tu perfil'), (close) =>
    form([field('name', t('Name', 'Nombre'), { value: state.me.me.name, required: true }), field('about', t('About you', 'Sobre ti'), { type: 'area', value: state.me.me.about, maxlength: 400 }), field('area', t('Area people see', 'Zona que ven los demás'), { options: [['', t('Not shown', 'No mostrar')], ...PLACES.map(([n]) => [n, n])], value: state.me.me.area })], t('Save', 'Guardar'), async (f) => {
      await act('me.edit', { about: '', area: '', ...f }, { as: null });
      close();
      refresh();
    })
  );
const newOrg = () =>
  sheet(t('Start a business or household', 'Crear negocio u hogar'), (close) =>
    form([field('kind', t('What is it?', '¿Qué es?'), { options: [['org', t('Business or organization', 'Negocio u organización')], ['household', t('Household', 'Hogar')]] }), field('name', t('Name', 'Nombre'), { required: true }), field('handle', t('Username', 'Usuario'), { required: true, autocapitalize: 'none' })], t('Create', 'Crear'), async (f) => {
      const r = await act('org.create', { ...f, handle: f.handle.toLowerCase() }, { as: null });
      state.as = r.org;
      close();
      refresh();
    })
  );
const SCOPES = () => ({ hire: t('Post jobs and pay', 'Publicar trabajos y pagar'), sell: t('Sell', 'Vender'), work: t('Take jobs', 'Tomar trabajos'), inventory: t('Stock', 'Inventario'), treasury: t('Move money', 'Mover dinero'), scan: t('Check tickets in', 'Validar entradas'), publish: t('Publish', 'Publicar'), staff: t('Manage people', 'Gestionar personas'), govern: t('Change rules', 'Cambiar reglas'), agents: t('Manage software agents', 'Gestionar agentes') });
async function staff(org) {
  const s = await view('org.staff', { org }, null);
  const names = SCOPES();
  await sheet(t('People and permissions', 'Personas y permisos'), (close) => [
    h('p.muted', t('Each person can do only what is listed. Nobody can hand out a power they do not hold.', 'Cada persona puede hacer solo lo que aparece aquí. Nadie puede dar un permiso que no tiene.')),
    h('div.list', s.staff.map((m) => h('div.item', who(m.card, `${m.title} · ${m.scopes.map((x) => names[x]).join(', ') || t('View only', 'Solo ver')}${m.joined_at ? '' : ' · ' + t('invited', 'invitado')}`), m.person !== state.me.me.id ? btn(t('Remove', 'Quitar'), async () => (await act('org.remove', { person: m.person }, { as: org }), close(), refresh()), { kind: 'small' }) : ''))),
    form([field('who', t('Username', 'Usuario'), { required: true, autocapitalize: 'none' }), field('title', t('Role name', 'Nombre de la función'), { required: true, placeholder: t('Cashier', 'Cajera') }), h('fieldset', h('legend', t('Can do', 'Puede')), s.scopes.map((x) => field('s_' + x, names[x], { type: 'check' })))], t('Invite', 'Invitar'), async (f) => {
      await act('org.invite', { who: f.who, title: f.title, scopes: s.scopes.filter((x) => f['s_' + x]) }, { as: org });
      close();
      toast(t('Invited. It takes effect when they join.', 'Invitación enviada. Aplica cuando acepte.'));
    }),
  ]);
}

async function security() {
  const s = await view('security', {}, null);
  const own = { as: null };
  const codes = async () => {
    const r = await act('recovery.codes', {}, own);
    await sheet(t('Save these now', 'Guárdalos ahora'), [h('p', t('Each code gets you back in once. They are shown only this time. Write them down or keep them where a stolen phone cannot reach.', 'Cada código te permite entrar una vez. Solo se muestran ahora. Escríbelos o guárdalos donde no los alcance quien robe tu teléfono.')), h('ul.codes', r.codes.map((c) => h('li', c))), h('p.muted', t('This is not a wallet phrase. PumpStation never asks for one.', 'Esto no es una frase de billetera. PumpStation nunca te pedirá una.'))]);
    refresh();
  };
  return page(
    t('Security and recovery', 'Seguridad y recuperación'),
    s.asks.filter((a) => a.mine).map((a) => h('div.note.bad', icon('shield-alert'), h('span', t('Someone asked to take over this account through your trusted contacts.', 'Alguien pidió recuperar esta cuenta con tus contactos.')), btn(t('It was not me. Cancel it', 'No fui yo. Cancelar'), async () => (await act('recovery.cancel', { recovery: a.id }, own), refresh()), { kind: 'danger' }))),
    section(t('If you lose this phone', 'Si pierdes este teléfono'), h('div.list', h('div.item', icon('key-round'), h('span', t('Recovery codes', 'Códigos de recuperación'), h('small', s.codesLeft ? t(`${s.codesLeft} left`, `Quedan ${s.codesLeft}`) : t('You have none. One lost phone could lock you out.', 'No tienes. Si pierdes el teléfono podrías quedarte fuera.'))), btn(s.codesLeft ? t('Make new ones', 'Crear nuevos') : t('Make codes', 'Crear códigos'), codes, { kind: s.codesLeft ? 'small' : 'small primary' })), s.contacts.map((c) => h('div.item', who(c.card, c.active_at && c.active_at <= Date.now() ? t('Trusted contact', 'Contacto de confianza') : c.accepted_at ? t(`Active ${until(c.active_at)}`, `Activo ${until(c.active_at)}`) : t('Waiting for them to accept', 'Esperando que acepte')), btn(t('Remove', 'Quitar'), async () => (await act('recovery.contact', { who: c.contact, remove: true }, own), refresh()), { kind: 'small' })))), h('div.actions', btn(t('Add a trusted contact', 'Agregar contacto de confianza'), addContact, { ic: 'user-plus' }))),
    s.helping.length || s.asks.some((a) => !a.mine) ? section(t('People counting on you', 'Personas que cuentan contigo'), h('div.list', s.helping.map((c) => h('div.item', who(c.card), c.accepted_at ? tag(t('You agreed to help', 'Aceptaste ayudar'), 'good') : btn(t('Agree to help', 'Aceptar'), async () => (await act('recovery.accept', { person: c.person }, own), refresh()), { kind: 'small primary' }))), s.asks.filter((a) => !a.mine).map((a) => h('div.item', who(a.card, t('Lost their phone. Call them first.', 'Perdió su teléfono. Llámale primero.')), btn(t('I called. Approve', 'Ya llamé. Aprobar'), async () => (await act('recovery.approve', { recovery: a.id }, own), toast(t('Approved.', 'Aprobado.')), refresh()), { kind: 'small' }))))) : '',
    section(t('Signed-in devices', 'Dispositivos conectados'), h('div.list', s.devices.filter((d) => !d.revoked_at).map((d) => h('div.item', icon('smartphone'), h('span', d.label, h('small', t('Since ', 'Desde ') + when(d.created_at))), d.current ? tag(t('This one', 'Este'), 'good') : btn(t('Remove', 'Quitar'), async () => ((await confirm(t('Remove this device?', '¿Quitar este dispositivo?'), t('It is signed out immediately. Use this if a phone was lost or stolen.', 'Se desconecta de inmediato. Úsalo si perdiste o te robaron el teléfono.'), t('Remove it', 'Quitar'), { kind: 'danger' })) && (await act('device.remove', { device: d.id }, own)), refresh()), { kind: 'small' }))))),
    section(t('Ways to sign in', 'Formas de entrar'), h('div.list', s.credentials.map((c) => h('div.item', icon(c.type === 'passkey' ? 'fingerprint-pattern' : 'text-cursor-input'), h('span', c.label), s.credentials.length > 1 ? btn(t('Remove', 'Quitar'), async () => (await act('credential.remove', { credential: c.id }, own), refresh()), { kind: 'small' }) : ''))), passkeys() ? h('div.actions', btn(t('Add a passkey', 'Agregar llave de acceso'), addKey, { ic: 'fingerprint-pattern' })) : ''),
    section(t('Who looked at your private details', 'Quién vio tus datos privados'), s.accessed.length ? h('div.list', s.accessed.map((a) => h('div.item', icon('eye'), h('span', a.reader, h('small', `${{ 'meeting place': t('Meeting place', 'Lugar de encuentro'), 'case evidence': t('Case evidence', 'Pruebas del caso') }[a.what] ?? a.what} · ${when(a.at)}`))))) : h('p.muted', t('Nobody yet.', 'Nadie todavía.'))),
    section(t('What you have confirmed', 'Lo que has confirmado'), h('div.list', s.facts.map((f) => h('div.item', icon('badge-check'), h('span', t(f.en, f.es), h('small', (f.source === 'self' ? t('You said so', 'Lo dijiste tú') : f.source) + ' · ' + t('until ', 'hasta ') + when(f.expires_at)))))))
  );
}
const addContact = () => sheet(t('Add a trusted contact', 'Agregar contacto de confianza'), (close) => [h('p', t('Choose someone you can call. You need three. They never see your money or messages.', 'Elige a alguien a quien puedas llamar. Necesitas tres. Nunca ven tu dinero ni tus mensajes.')), form([field('who', t('Their username', 'Su usuario'), { required: true, autocapitalize: 'none' })], t('Ask them', 'Pedirle'), async (f) => (await act('recovery.contact', f, { as: null }), close(), refresh()))]);
async function addKey() {
  const s = await auth('passkey-add-start');
  const { startRegistration } = await import('/vendor/webauthn/index.js');
  const response = await startRegistration({ optionsJSON: s.options });
  const { proveIt } = await import('../kit.js');
  const add = () => auth('passkey-add', { ticket: s.ticket, response, label: label() });
  await add().catch(async (e) => {
    if (e.code !== 'STEP_UP') throw e;
    await proveIt();
    toast(t('Confirmed. Tap Add a passkey once more.', 'Confirmado. Toca Agregar llave una vez más.'));
    throw Object.assign(e, { silent: true });
  });
  refresh();
}
async function notices() {
  const { list } = await view('notices', {}, null);
  if (list[0] && !list[0].read_at) act('notices.read', { upTo: list[0].id }, { as: null }).catch(() => {});
  const to = (n) => (n.ref.startsWith('ag_') ? 'deal/' + n.ref : n.ref.startsWith('of_') ? 'offer/' + n.ref : ['security', 'recovery'].includes(n.kind) ? 'security' : n.kind === 'org' ? 'you' : (links.find((l) => l.kind === n.kind)?.to ?? 'you'));
  return page(t('Updates', 'Novedades'), list.length ? h('div.list', list.map((n) => h('a.item', { href: '#' + to(n), class: n.read_at ? '' : 'new' }, icon({ security: 'shield', case: 'scale', settled: 'circle-check', work: 'briefcase', org: 'store', recovery: 'life-buoy' }[n.kind] ?? 'bell'), h('span', t(n.en, n.es), h('small', until(n.at)))))) : empty('bell', t('Nothing new', 'Nada nuevo'), t('Answers, approvals and payments show up here.', 'Aquí verás respuestas, aprobaciones y pagos.')));
}
void facts;
void go;
export default { routes: { enter: { public: true, run: enter }, you: { run: you }, security: { run: security }, notices: { run: notices } } };
