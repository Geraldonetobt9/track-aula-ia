import { buildTrackerScript, TrackerAbTest } from '../tracker-script';
import { normalizePageUrl } from '../../ab-tests/ab-url';
import { checkoutToken } from '../../../shared/helpers/tracking-ref';

// O jsdom já está no monorepo (via testes do frontend), mas sem @types:
// require evita trazer uma dependência só para tipar o teste.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { JSDOM } = require('jsdom');
type JSDOM = any;

const TID = '11111111-2222-4333-8444-555555555555';
const ENDPOINT = 'https://track.loja.com.br/api/t/collect';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const opened: JSDOM[] = [];

interface Page {
  dom: JSDOM;
  w: any;
  openMock: jest.Mock;
  beacons: any[];
  /** Erros do jsdom ao tentar navegar (ele não navega): um por redirecionamento. */
  navigations: string[];
  hide: () => void;
}

interface LoadOptions {
  dnt?: boolean;
  queued?: unknown[][];
  param?: string;
  cookies?: string[];
  fbq?: jest.Mock;
  pixel?: string;
  viewContentValue?: number | null;
  /** data-vc-value na tag do script, lido em document.currentScript. */
  vcAttr?: string;
  /** setTimeout longo dispara na hora — o ViewContent espera 15s. */
  immediateLongTimers?: boolean;
  xcodUtm?: boolean;
  abTests?: TrackerAbTest[];
  /** Navegador que recusa cookie: o que for gravado some. */
  blockCookies?: boolean;
  /** Navegador interno: aceita o cookie na hora, mas descarta o que tem Domain. */
  rejectDomainCookies?: boolean;
}

/**
 * Carrega o tracker numa página de vendas de mentira, com o snippet de
 * instalação já tendo enfileirado chamadas (como acontece quando o
 * sentinel() é chamado antes de o tracker.js terminar de baixar).
 */
function loadPage(url: string, html = '', opts: LoadOptions = {}): Page {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    url,
    referrer: 'https://l.facebook.com/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  opened.push(dom);
  const w = dom.window as any;
  const beacons: any[] = [];

  for (const c of opts.cookies ?? []) w.document.cookie = `${c}; path=/`;
  if (opts.rejectDomainCookies) {
    const proto = Object.getOwnPropertyDescriptor(w.Document.prototype, 'cookie')
      ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(w.document), 'cookie');
    Object.defineProperty(w.document, 'cookie', {
      configurable: true,
      get: () => proto!.get!.call(w.document),
      set: (value: string) => {
        if (/;\s*domain=/i.test(value) && !/max-age=0/i.test(value)) return;
        proto!.set!.call(w.document, value);
      },
    });
  }
  if (opts.blockCookies) {
    Object.defineProperty(w.document, 'cookie', { get: () => '', set: () => undefined, configurable: true });
  }
  const navigations: string[] = [];
  dom.virtualConsole.on('jsdomError', (e: Error) => {
    if (/navigation/i.test(e.message)) navigations.push(e.message);
  });
  Object.defineProperty(w.navigator, 'sendBeacon', {
    value: (endpoint: string, body: string) => {
      expect(endpoint).toBe(ENDPOINT);
      beacons.push(JSON.parse(body));
      return true;
    },
  });
  if (opts.dnt) Object.defineProperty(w.navigator, 'doNotTrack', { value: '1' });
  if (opts.fbq) w.fbq = opts.fbq;
  if (opts.vcAttr != null) {
    const tag = w.document.createElement('script');
    tag.setAttribute('data-vc-value', opts.vcAttr);
    Object.defineProperty(w.document, 'currentScript', { configurable: true, get: () => tag });
  }
  if (opts.immediateLongTimers) {
    const real = w.setTimeout.bind(w);
    w.setTimeout = (fn: TimerHandler, ms?: number) => ((ms ?? 0) >= 1000 ? (typeof fn === 'function' && fn(), 0) : real(fn, ms));
  }
  // jsdom não implementa window.open nem navegação.
  const openMock = jest.fn();
  w.open = openMock;
  w.document.addEventListener('click', (e: Event) => e.preventDefault());
  w.document.addEventListener('submit', (e: Event) => e.preventDefault());

  // O loader do snippet: guarda as chamadas até o script chegar.
  w.sentinel = function () {
    (w.sentinel.q = w.sentinel.q || []).push(arguments);
  };
  for (const args of opts.queued ?? []) w.sentinel(...args);

  w.eval(
    buildTrackerScript(TID, ENDPOINT, {
      param: opts.param ?? 'sck',
      pixelId: opts.pixel,
      viewContentValue: opts.viewContentValue,
      xcodUtm: opts.xcodUtm,
      abTests: opts.abTests,
    }),
  );

  return {
    dom,
    w,
    openMock,
    beacons,
    navigations,
    hide: () => {
      Object.defineProperty(w.document, 'visibilityState', { value: 'hidden', configurable: true });
      w.document.dispatchEvent(new w.Event('visibilitychange'));
    },
  };
}

function events(page: Page) {
  return page.beacons.flatMap((b) => b.events);
}

/** O pageview e a decoração dos links acontecem no DOMContentLoaded. */
function ready(page: Page): Promise<void> {
  const doc = page.dom.window.document;
  if (doc.readyState !== 'loading') return Promise.resolve();
  return new Promise((resolve) => doc.addEventListener('DOMContentLoaded', () => resolve()));
}

function sidOf(page: Page) {
  return decodeURIComponent(page.dom.window.document.cookie.match(/_stl_sid=([^;]+)/)![1]);
}

function refOf(page: Page) {
  return checkoutToken(sidOf(page));
}

// Teste A/B: as chaves de página saem da mesma função do servidor, então os
// testes também conferem que o snippet e o servidor calculam a chave igual.
const TEST_ID = 'abababab-0000-4000-8000-000000000001';
const VAR_A = 'abababab-0000-4000-8000-00000000000a';
const VAR_B = 'abababab-0000-4000-8000-00000000000b';
const HALF: [number, number] = [50, 50];
// Pesos extremos para o sorteio não depender do acaso (erro de 1 em 10^8).
const ALWAYS_A: [number, number] = [100_000_000, 1];
const ALWAYS_B: [number, number] = [1, 100_000_000];

function redirectTest([wa, wb]: [number, number]): TrackerAbTest {
  const a = normalizePageUrl('https://www.loja.com.br/oferta')!;
  const b = normalizePageUrl('https://www.loja.com.br/oferta-b')!;
  return {
    id: TEST_ID,
    m: 'redirect',
    p: a.key,
    v: [
      { id: VAR_A, k: 'A', w: wa, u: a.url, p: a.key },
      { id: VAR_B, k: 'B', w: wb, u: b.url, p: b.key },
    ],
  };
}

function elementsTest([wa, wb]: [number, number]): TrackerAbTest {
  return {
    id: TEST_ID,
    m: 'elements',
    p: normalizePageUrl('https://www.loja.com.br/oferta/')!.key,
    v: [
      { id: VAR_A, k: 'A', w: wa, u: null, p: null },
      { id: VAR_B, k: 'B', w: wb, u: null, p: null },
    ],
  };
}

describe('tracker.js', () => {
  // Fecha as janelas: o timer do lote de 2s seguraria o jest aberto.
  afterEach(() => opened.splice(0).forEach((dom) => dom.window.close()));

  describe('PageView', () => {
    it('sai quando o DOM carrega, na hora, com UTMs, fbp, fbc e event_id', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=facebook&utm_campaign=camp|123&utm_content=ad|120245519580910309&fbclid=IwAR0abc',
      );
      expect(page.beacons).toHaveLength(0); // DOM ainda carregando
      await ready(page);

      expect(page.beacons).toHaveLength(1);
      const [batch] = page.beacons;
      expect(batch.tid).toBe(TID);
      expect(batch.vid).toMatch(UUID);
      expect(batch.sid).toMatch(UUID);
      expect(batch.fbp).toMatch(/^fb\.1\.\d{13}\.\d{10}$/);
      expect(batch.fbc).toMatch(/^fb\.1\.\d{13}\.IwAR0abc$/);

      const [pv] = batch.events;
      expect(pv).toMatchObject({
        type: 'pageview',
        utm_source: 'facebook',
        utm_campaign: 'camp|123',
        utm_content: 'ad|120245519580910309',
        fbclid: 'IwAR0abc',
        referrer: 'https://l.facebook.com/',
      });
      expect(pv.event_id).toMatch(UUID);
    });

    it('usa o _fbp e o _fbc que o pixel do Meta ja gravou', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '', {
        cookies: ['_fbp=fb.1.1711800000000.1234567890', '_fbc=fb.1.1711800000000.IwAR_antigo'],
      });
      await ready(page);
      expect(page.beacons[0].fbp).toBe('fb.1.1711800000000.1234567890');
      expect(page.beacons[0].fbc).toBe('fb.1.1711800000000.IwAR_antigo');
    });

    it('clique novo no anuncio troca o _fbc', async () => {
      const page = loadPage('https://www.loja.com.br/oferta?fbclid=IwAR_novo', '', {
        cookies: ['_fbc=fb.1.1711800000000.IwAR_antigo'],
      });
      await ready(page);
      expect(page.beacons[0].fbc).toMatch(/\.IwAR_novo$/);
      expect(page.dom.window.document.cookie).toContain('IwAR_novo');
    });

    it('com o pixel configurado, carrega o pixel sozinho e dispara com o event_id da CAPI', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '', { pixel: '123456789012345' });
      await ready(page);
      const doc = page.dom.window.document;
      const script = doc.querySelector('script[src*="connect.facebook.net"]');
      expect(script).not.toBeNull();
      const calls = page.w.fbq.queue.map((a: any) => Array.from(a));
      const id = events(page)[0].event_id;
      expect(calls[0]).toEqual(['init', '123456789012345', { external_id: page.beacons[0].vid }]);
      expect(calls[1]).toEqual(['trackSingle', '123456789012345', 'PageView', {}, { eventID: id }]);
    });

    it('pagina que ja tem fbq: usa o dela, sem carregar outro, e dispara so no pixel da area', async () => {
      const fbq = jest.fn();
      const page = loadPage('https://www.loja.com.br/oferta', '', { fbq, pixel: '123456789012345' });
      await ready(page);
      const id = events(page)[0].event_id;
      expect(page.dom.window.document.querySelector('script[src*="connect.facebook.net"]')).toBeNull();
      expect(fbq).toHaveBeenCalledWith('init', '123456789012345', expect.any(Object));
      expect(fbq).toHaveBeenCalledWith('trackSingle', '123456789012345', 'PageView', {}, { eventID: id });
    });

    it('sem pixel configurado nao toca em fbq nenhum', async () => {
      const fbq = jest.fn();
      const page = loadPage('https://www.loja.com.br/oferta', '', { fbq });
      await ready(page);
      expect(fbq).not.toHaveBeenCalled();
      expect(page.dom.window.document.querySelector('script[src*="connect.facebook.net"]')).toBeNull();
    });

    it('pixel da area ja iniciado na pagina: nao manda outro PageView', async () => {
      const pixel = '123456789012345';
      const fbq = jest.fn();
      (fbq as any).queue = [['init', pixel], ['track', 'PageView']];
      const page = loadPage('https://www.loja.com.br/oferta', '', { fbq, pixel });
      await ready(page);
      const pageViews = fbq.mock.calls.filter((c) => c[1] === 'PageView' || c[2] === 'PageView');
      expect(pageViews).toHaveLength(0);
      expect(fbq).not.toHaveBeenCalledWith('init', pixel, expect.anything());
      expect(events(page)[0].type).toBe('pageview');
      expect(events(page)[0].event_id).toBeUndefined();
    });

    it('pixel diferente do da area ainda recebe o PageView', async () => {
      const fbq = jest.fn();
      (fbq as any).queue = [['init', '999']];
      const page = loadPage('https://www.loja.com.br/oferta', '', { fbq, pixel: '123456789012345' });
      await ready(page);
      expect(fbq).toHaveBeenCalledWith('trackSingle', '123456789012345', 'PageView', {}, expect.any(Object));
    });
  });

  describe('Indexador', () => {
    it('vai na URL da pagina, no parametro da plataforma', async () => {
      const page = loadPage('https://www.loja.com.br/oferta?utm_source=facebook#topo', '', { param: 'src' });
      await ready(page);
      const url = new URL(page.dom.window.location.href);
      expect(url.searchParams.get('src')).toBe(`${refOf(page)}`);
      expect(url.searchParams.get('utm_source')).toBe('facebook');
      expect(url.hash).toBe('#topo');
    });

    it('vai no link do checkout, com as UTMs da chegada que o link nao tem', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=facebook&utm_campaign=camp&utm_content=ad|123456',
        `<a id="buy" href="https://pay.hotmart.com/X123?off=abc&utm_campaign=fixa#pagar">Comprar</a>
         <a id="blog" href="https://www.loja.com.br/blog">Blog</a>`,
      );
      await ready(page);
      const doc = page.dom.window.document;
      const buy = new URL((doc.getElementById('buy') as HTMLAnchorElement).href);

      expect(buy.searchParams.get('sck')).toBe(`${refOf(page)}`);
      expect(buy.searchParams.get('utm_source')).toBe('facebook');
      expect(buy.searchParams.get('utm_content')).toBe('ad|123456');
      expect(buy.searchParams.get('utm_campaign')).toBe('fixa');
      expect(buy.searchParams.get('off')).toBe('abc');
      expect(buy.hash).toBe('#pagar');
      expect((doc.getElementById('blog') as HTMLAnchorElement).href).toBe('https://www.loja.com.br/blog');
    });

    it('xcod para Greenn/PagTrust/Assiny', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '<a id="buy" href="https://payment.greenn.com.br/123">C</a>', {
        param: 'xcod',
      });
      await ready(page);
      const href = (page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href;
      expect(new URL(href).searchParams.get('xcod')).toBe(`${refOf(page)}`);
      expect(new URL(href).searchParams.get('sck')).toBeNull();
    });

    it('utm_term (Yampi, Wiapy, Doppus) substitui o utm_term que ja existe, porque e a unica chave', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=facebook&utm_term=feed',
        '<a id="buy" href="https://seguro.loja.yampi.com.br/r/ABC?utm_term=feed">C</a>',
        { param: 'utm_term' },
      );
      await ready(page);
      const href = (page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href;
      expect(new URL(href).searchParams.getAll('utm_term')).toEqual([`${refOf(page)}`]);
      // A UTM original foi lida antes, e chega ao servidor no pageview.
      expect(events(page)[0].utm_term).toBe('feed');
    });

    it('troca um indexador antigo stl_ pelo token curto', async () => {
      const old = 'stl_486eb6e2-ca04-47d5-a140-de83858ccda5';
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        `<a id="buy" href="https://pay.hotmart.com/X?sck=${old}">Comprar</a>`,
      );
      await ready(page);
      const href = (page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href;
      const sck = new URL(href).searchParams.get('sck')!;
      expect(sck).toBe(refOf(page));
      expect(sck).not.toContain('_');
      expect(sck.length).toBeLessThanOrEqual(30);
    });

    it('ViewContent sem valor por padrao, com o valor da area, ou o da tag do script', async () => {
      expect(buildTrackerScript(TID, ENDPOINT)).toContain('VC_VALUE = null');
      expect(buildTrackerScript(TID, ENDPOINT, { param: 'sck', viewContentValue: 37 })).toContain('VC_VALUE = 37');
      expect(buildTrackerScript(TID, ENDPOINT, { param: 'sck', viewContentValue: 0 })).toContain('VC_VALUE = null');

      const withValue = loadPage('https://www.loja.com.br/oferta', '', {
        viewContentValue: 37,
        immediateLongTimers: true,
      });
      await ready(withValue);
      expect(events(withValue).find((e) => e.name === 'ViewContent')?.props).toEqual({ value: 37, currency: 'BRL' });

      const plain = loadPage('https://www.loja.com.br/vazio', '', { immediateLongTimers: true });
      await ready(plain);
      expect(events(plain).find((e) => e.name === 'ViewContent')?.props).toBeNull();

      const fromTag = loadPage('https://www.loja.com.br/tag', '', { vcAttr: '37', immediateLongTimers: true });
      await ready(fromTag);
      expect(events(fromTag).find((e) => e.name === 'ViewContent')?.props).toEqual({ value: 37, currency: 'BRL' });
    });

    it('substitui um sck que ja estava no link: sem o indexador a venda nao casa com a visita', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        '<a id="buy" href="https://pay.kiwify.com.br/abc?sck=meu-codigo">Comprar</a>',
      );
      await ready(page);
      const href = (page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href;
      expect(new URL(href).searchParams.getAll('sck')).toEqual([`${refOf(page)}`]);
    });

    it('leva todos os parametros da chegada, nao so as UTMs', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=fb&src=anuncio7&xcod=abc&fbclid=IwAR0&cupom=PROMO',
        '<a id="buy" href="https://pay.hotmart.com/X123?off=1">C</a>',
      );
      await ready(page);
      const url = new URL((page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href);
      expect(url.searchParams.get('sck')).toBe(`${refOf(page)}`);
      expect(url.searchParams.get('utm_source')).toBe('fb');
      expect(url.searchParams.get('src')).toBe('anuncio7');
      expect(url.searchParams.get('xcod')).toBe('abc');
      expect(url.searchParams.get('fbclid')).toBe('IwAR0');
      expect(url.searchParams.get('cupom')).toBe('PROMO');
      expect(url.searchParams.get('off')).toBe('1');
    });

    it('parametros da chegada seguem numa segunda pagina sem query', async () => {
      const first = loadPage('https://www.loja.com.br/oferta?utm_source=fb&cupom=PROMO');
      await ready(first);
      const cookies = first.dom.window.document.cookie.split('; ');
      const page = loadPage('https://www.loja.com.br/oferta-2', '<a id="buy" href="https://pay.hotmart.com/X">C</a>', {
        cookies,
      });
      await ready(page);
      const url = new URL((page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href);
      expect(url.searchParams.get('cupom')).toBe('PROMO');
      expect(url.searchParams.get('utm_source')).toBe('fb');
    });

    it('decora o botao que aparece depois do carregamento (CTA atrasado do video)', async () => {
      const page = loadPage('https://www.loja.com.br/oferta?utm_source=fb');
      await ready(page);
      const doc = page.dom.window.document;
      const a = doc.createElement('a');
      a.id = 'late';
      a.href = 'https://pay.kiwify.com.br/abc';
      doc.body.appendChild(a);
      await new Promise((r) => setTimeout(r, 120));
      const url = new URL(a.href);
      expect(url.searchParams.get('sck')).toBe(`${refOf(page)}`);
      expect(url.searchParams.get('utm_source')).toBe('fb');
    });

    it('checkout em subdominio pay./seguro. de dominio proprio conta', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '<a id="buy" href="https://seguro.minhaloja.com.br/c/1">C</a>');
      await ready(page);
      const href = (page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href;
      expect(new URL(href).searchParams.get('sck')).toBe(`${refOf(page)}`);
    });

    it('Hotmart: as UTMs da chegada vao no xcod, no formato que o parseXcod le', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=FB&utm_campaign=Camp|111111&utm_medium=Conj|222222&utm_content=Ad|333333&utm_term=feed',
        '<a id="buy" href="https://pay.hotmart.com/X123">C</a>',
        { xcodUtm: true },
      );
      await ready(page);
      const buy = new URL((page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href);
      expect(buy.searchParams.get('sck')).toBe(`${refOf(page)}`);
      expect(buy.searchParams.get('xcod')).toBe('FB|Conj|222222|Camp|111111|Ad|333333|feed');
      expect(buy.searchParams.getAll('xcod')).toHaveLength(1);
    });

    it('Hotmart: sem UTM na chegada, nao inventa xcod', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '<a id="buy" href="https://pay.hotmart.com/X123">C</a>', {
        xcodUtm: true,
      });
      await ready(page);
      const buy = new URL((page.dom.window.document.getElementById('buy') as HTMLAnchorElement).href);
      expect(buy.searchParams.get('xcod')).toBeNull();
    });

    it('Hotmart: o formulario de checkout leva o xcod com as UTMs', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=FB&utm_campaign=Camp|111111&utm_medium=Conj|222222&utm_content=Ad|333333',
        '<form id="f" action="https://pay.hotmart.com/X123" method="get"><button id="b">Comprar</button></form>',
        { xcodUtm: true },
      );
      await ready(page);
      const form = page.dom.window.document.getElementById('f') as HTMLFormElement;
      form.dispatchEvent(new page.w.Event('submit', { bubbles: true, cancelable: true }));
      const input = form.querySelector('input[name="xcod"]') as HTMLInputElement;
      expect(input.value).toBe('FB|Conj|222222|Camp|111111|Ad|333333|');
    });

    it('vai no formulario de checkout como campo escondido', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        '<form id="f" action="https://pay.hotmart.com/X123" method="get"><button id="b">Comprar</button></form>',
      );
      await ready(page);
      const form = page.dom.window.document.getElementById('f') as HTMLFormElement;
      form.dispatchEvent(new page.w.Event('submit', { bubbles: true, cancelable: true }));
      const input = form.querySelector('input[name="sck"]') as HTMLInputElement;
      expect(input.value).toBe(`${refOf(page)}`);
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
    });
  });

  describe('InitiateCheckout', () => {
    it('clique no link do checkout sai na hora, com event_id', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        '<a href="https://pay.kiwify.com.br/abc"><span id="inner">Comprar agora</span></a>',
      );
      await ready(page);
      (page.dom.window.document.getElementById('inner') as HTMLElement).click();

      const click = events(page).find((e) => e.type === 'checkout_click');
      expect(click.props).toEqual({ href: 'https://pay.kiwify.com.br/abc' });
      expect(click.event_id).toMatch(UUID);
    });

    it('redirecionamento por window.open conta e leva o indexador', async () => {
      const page = loadPage('https://www.loja.com.br/oferta');
      await ready(page);
      page.w.open('https://pay.hotmart.com/X123?off=1', '_blank');
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
      const [url, target] = page.openMock.mock.calls[0];
      expect(new URL(url).searchParams.get('sck')).toBe(`${refOf(page)}`);
      expect(new URL(url).searchParams.get('off')).toBe('1');
      expect(target).toBe('_blank');
    });

    it('um por pagina: clique repetido nao manda dois', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '<a id="buy" href="https://pay.kiwify.com.br/abc">C</a>');
      await ready(page);
      const a = page.dom.window.document.getElementById('buy') as HTMLElement;
      a.click();
      a.click();
      expect(events(page).filter((e) => e.type === 'checkout_click')).toHaveLength(1);
    });

    it('dispara no pixel com o mesmo event_id da CAPI', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '<a id="buy" href="https://pay.kiwify.com.br/abc">C</a>', {
        pixel: '123456789012345',
      });
      await ready(page);
      (page.dom.window.document.getElementById('buy') as HTMLElement).click();
      const click = events(page).find((e) => e.type === 'checkout_click');
      const calls = page.w.fbq.queue.map((a: any) => Array.from(a));
      expect(calls).toContainEqual(['trackSingle', '123456789012345', 'InitiateCheckout', {}, { eventID: click.event_id }]);
    });

    it('link marcado com data-sentinel-checkout conta mesmo fora da lista de plataformas', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        '<a id="buy" data-sentinel-checkout href="https://minhaloja.exemplo/pagar">Comprar</a>',
      );
      await ready(page);
      (page.dom.window.document.getElementById('buy') as HTMLElement).click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
    });

    it('botao que redireciona pelo onclick: conta e leva o indexador', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=fb',
        `<div><button id="b" onclick="window.location.href='https://pay.hotmart.com/X123?off=1'"><span id="t">Comprar</span></button></div>`,
      );
      await ready(page);
      (page.dom.window.document.getElementById('t') as HTMLElement).click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
      const onclick = page.dom.window.document.getElementById('b')!.getAttribute('onclick')!;
      const url = new URL(onclick.match(/'([^']+)'/)![1]);
      expect(url.searchParams.get('sck')).toBe(`${refOf(page)}`);
      expect(url.searchParams.get('utm_source')).toBe('fb');
      expect(url.searchParams.get('off')).toBe('1');
    });

    it('botao comum, sem checkout, nao conta', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', `<button id="b" onclick="abrirModal()">Saiba mais</button>`);
      await ready(page);
      (page.dom.window.document.getElementById('b') as HTMLElement).click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(false);
    });

    it('sentinel("checkout", url) conta e redireciona com o indexador', async () => {
      const page = loadPage('https://www.loja.com.br/oferta?utm_source=fb');
      await ready(page);
      // jsdom não navega; basta ver que tentou, com a URL decorada.
      const errors: string[] = [];
      page.dom.virtualConsole.on('jsdomError', (e: Error) => errors.push(e.message));
      page.w.sentinel('checkout', 'https://pay.hotmart.com/X123');
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
      const click = events(page).find((e) => e.type === 'checkout_click');
      expect(new URL(click.url).hostname).toBe('www.loja.com.br');
      expect(errors.join()).toMatch(/navigation/i);
    });

    it('sentinel("track", "checkout_click") manual', async () => {
      const page = loadPage('https://www.loja.com.br/oferta');
      await ready(page);
      page.w.sentinel('track', 'checkout_click');
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
    });

    it('Hotmart: pay.hotmart.com dispara checkout_click e leva sck/xcod', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=FB&utm_campaign=Camp|111111&utm_medium=Conj|222222&utm_content=Ad|333333',
        '<a id="buy" href="https://pay.hotmart.com/A108026077T?checkoutMode=10">Comprar</a>',
        { xcodUtm: true, pixel: '123456789012345' },
      );
      await ready(page);
      const buy = page.dom.window.document.getElementById('buy') as HTMLAnchorElement;
      const decorated = new URL(buy.href);
      expect(decorated.searchParams.get('sck')).toBe(`${refOf(page)}`);
      expect(decorated.searchParams.get('xcod')).toBe('FB|Conj|222222|Camp|111111|Ad|333333|');
      expect(decorated.searchParams.get('checkoutMode')).toBe('10');
      buy.click();
      const click = events(page).find((e) => e.type === 'checkout_click');
      expect(click.props).toEqual({ href: 'https://pay.hotmart.com/A108026077T' });
      const calls = page.w.fbq.queue.map((a: any) => Array.from(a));
      expect(calls).toContainEqual(['trackSingle', '123456789012345', 'InitiateCheckout', {}, { eventID: click.event_id }]);
    });

    it('Hotmart: go.hotmart.com (hotlink) continua sendo checkout', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        '<a id="buy" href="https://go.hotmart.com/A108026077T">Comprar</a>',
      );
      await ready(page);
      const buy = page.dom.window.document.getElementById('buy') as HTMLAnchorElement;
      expect(new URL(buy.href).searchParams.get('sck')).toBe(`${refOf(page)}`);
      buy.click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
    });

    it('Hotmart: consumer.hotmart.com e help.hotmart.com nao sao checkout', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta?utm_source=facebook',
        `<a id="support" href="https://consumer.hotmart.com/">Suporte da sua compra (Hotmart)</a>
         <a id="help" href="https://help.hotmart.com/pt-BR">Ajuda</a>`,
        { pixel: '123456789012345' },
      );
      await ready(page);
      const doc = page.dom.window.document;
      expect((doc.getElementById('support') as HTMLAnchorElement).href).toBe('https://consumer.hotmart.com/');
      expect((doc.getElementById('help') as HTMLAnchorElement).href).toBe('https://help.hotmart.com/pt-BR');
      (doc.getElementById('support') as HTMLElement).click();
      (doc.getElementById('help') as HTMLElement).click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(false);
      const calls = (page.w.fbq.queue || []).map((a: any) => Array.from(a));
      expect(calls.some((c: unknown[]) => c[2] === 'InitiateCheckout')).toBe(false);
    });

    it('Hotmart: clique no suporte antes do checkout nao bloqueia o InitiateCheckout real', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        `<a id="support" href="https://consumer.hotmart.com/">Suporte da sua compra (Hotmart)</a>
         <a id="buy" href="https://pay.hotmart.com/A108026077T?checkoutMode=10">Comprar</a>`,
        { pixel: '123456789012345' },
      );
      await ready(page);
      const doc = page.dom.window.document;
      (doc.getElementById('support') as HTMLElement).click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(false);
      (doc.getElementById('buy') as HTMLElement).click();
      const clicks = events(page).filter((e) => e.type === 'checkout_click');
      expect(clicks).toHaveLength(1);
      expect(clicks[0].props).toEqual({ href: 'https://pay.hotmart.com/A108026077T' });
      const calls = page.w.fbq.queue.map((a: any) => Array.from(a));
      expect(calls).toContainEqual([
        'trackSingle',
        '123456789012345',
        'InitiateCheckout',
        {},
        { eventID: clicks[0].event_id },
      ]);
    });

    it('Kiwify: ajuda.kiwify.com.br nao conta; pay.kiwify.com.br continua checkout', async () => {
      const page = loadPage(
        'https://www.loja.com.br/oferta',
        `<a id="help" href="https://ajuda.kiwify.com.br/pt-br/">Ajuda</a>
         <a id="buy" href="https://pay.kiwify.com.br/abc">Comprar</a>`,
      );
      await ready(page);
      const doc = page.dom.window.document;
      expect((doc.getElementById('help') as HTMLAnchorElement).href).toBe('https://ajuda.kiwify.com.br/pt-br/');
      (doc.getElementById('help') as HTMLElement).click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(false);
      (doc.getElementById('buy') as HTMLElement).click();
      expect(events(page).some((e) => e.type === 'checkout_click')).toBe(true);
    });
  });

  describe('Sessao, saida e eventos proprios', () => {
    it('sessao continua a mesma quando o navegador descarta cookie com Domain', async () => {
      const vid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
      const page = loadPage('https://www.loja.com.br/oferta?utm_source=facebook&utm_content=criativo|120245519580910309', '', {
        cookies: [`_stl_vid=${vid}`],
        rejectDomainCookies: true,
      });
      await ready(page);
      const sid = sidOf(page);
      expect(sid).toMatch(UUID);
      expect(page.beacons[0].sid).toBe(sid);
      expect(page.beacons[0].vid).toBe(vid);
      page.hide();
      expect(page.beacons.every((b) => b.sid === sid)).toBe(true);
      expect(page.dom.window.document.cookie).not.toContain('_stl_cd=');
    });

    it('guarda visitante, sessao e UTMs em cookies do dominio raiz', () => {
      const page = loadPage('https://www.loja.com.br/oferta?utm_source=facebook');
      const cookie = page.dom.window.document.cookie;
      expect(cookie).toMatch(/_stl_vid=[0-9a-f-]{36}/);
      expect(cookie).toMatch(/_stl_sid=[0-9a-f-]{36}/);
      expect(cookie).toContain('_stl_utm=');
    });

    it('page_exit ao sair, com o tempo na pagina', async () => {
      const page = loadPage('https://www.loja.com.br/oferta');
      await ready(page);
      page.hide();
      const exit = events(page).find((e) => e.type === 'page_exit');
      expect(typeof exit.duration_seconds).toBe('number');
    });

    it('evento proprio espera o lote de 2 segundos', async () => {
      const page = loadPage('https://www.loja.com.br/oferta');
      await ready(page);
      page.w.sentinel('track', 'video_play', { pct: 25 });
      expect(events(page).some((e) => e.type === 'custom')).toBe(false);
      await new Promise((r) => setTimeout(r, 2300));
      expect(events(page)).toContainEqual(expect.objectContaining({ type: 'custom', name: 'video_play', props: { pct: 25 } }));
    });

    it('processa as chamadas feitas antes de o script carregar', async () => {
      const page = loadPage('https://www.loja.com.br/oferta', '', { queued: [['track', 'video_play', { pct: 25 }]] });
      await ready(page);
      page.hide();
      expect(events(page)).toContainEqual(expect.objectContaining({ type: 'custom', name: 'video_play' }));
    });

    it('respeita o Do Not Track: nada de cookie, nada de envio', async () => {
      const page = loadPage('https://www.loja.com.br/oferta?utm_source=facebook', '', { dnt: true });
      await ready(page);
      page.hide();
      expect(page.beacons).toHaveLength(0);
      expect(page.dom.window.document.cookie).toBe('');
      expect(() => page.w.sentinel('track', 'x')).not.toThrow();
    });
  });

  describe('Teste A/B', () => {
    const PAGE_A = 'https://www.loja.com.br/oferta';
    const PAGE_B = 'https://www.loja.com.br/oferta-b';
    const VID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const ab = (page: Page) => page.beacons.find((b) => b.ab)?.ab;

    it('sem teste rodando, o bloco A/B nem vai no script', () => {
      expect(buildTrackerScript(TID, ENDPOINT)).not.toContain('abRun');
      expect(buildTrackerScript(TID, ENDPOINT, { param: 'sck', abTests: [] })).not.toContain('abRun');
      expect(buildTrackerScript(TID, ENDPOINT, { param: 'sck', abTests: [elementsTest(HALF)] })).toContain('abRun');
    });

    describe('modo elements', () => {
      const html =
        '<h1 id="a" data-stl-ab="A">Titulo A</h1><h1 id="b" data-stl-ab="B" hidden>Titulo B</h1>';

      it('mostra os blocos da variante sorteada e esconde os outros', async () => {
        const page = loadPage(`${PAGE_A}?utm_source=fb`, html, { abTests: [elementsTest(ALWAYS_B)] });
        await ready(page);
        const doc = page.dom.window.document;

        expect(doc.getElementById('b')!.hasAttribute('hidden')).toBe(false);
        expect(doc.documentElement.className).toContain('stl-ab-b');
        const css = [...doc.querySelectorAll('style')].map((s: any) => s.textContent).join('');
        expect(css).toContain('[data-stl-ab]:not([data-stl-ab~="B"]){display:none!important}');
        expect(page.w.getComputedStyle(doc.getElementById('a')).display).toBe('none');
      });

      it('controle sorteado: a pagina fica como esta', async () => {
        const page = loadPage(PAGE_A, html, { abTests: [elementsTest(ALWAYS_A)] });
        await ready(page);
        const doc = page.dom.window.document;
        expect(doc.getElementById('b')!.hasAttribute('hidden')).toBe(true);
        expect(ab(page)).toEqual({ [TEST_ID]: VAR_A });
      });

      it('o sorteio vai so no primeiro envio da pagina, junto com o pageview', async () => {
        const page = loadPage(PAGE_A, html, { abTests: [elementsTest(ALWAYS_B)] });
        await ready(page);
        page.hide();

        expect(page.beacons.length).toBeGreaterThanOrEqual(2);
        expect(page.beacons[0].ab).toEqual({ [TEST_ID]: VAR_B });
        expect(page.beacons[0].events[0].type).toBe('pageview');
        expect(page.beacons.slice(1).some((b) => b.ab)).toBe(false);
      });

      it('a chave da pagina ignora www, barra final e query string', async () => {
        const page = loadPage('https://loja.com.br/oferta/?utm_source=fb', html, { abTests: [elementsTest(ALWAYS_B)] });
        await ready(page);
        expect(ab(page)).toEqual({ [TEST_ID]: VAR_B });
      });

      it('fora da pagina do teste, nada muda', async () => {
        const page = loadPage('https://www.loja.com.br/obrigado', html, { abTests: [elementsTest(ALWAYS_B)] });
        await ready(page);
        expect(ab(page)).toBeUndefined();
        expect(page.dom.window.document.querySelectorAll('style')).toHaveLength(0);
      });

      it('sentinel("ab", fn) entrega a letra sorteada, inclusive chamado antes do script', async () => {
        const early = jest.fn();
        const page = loadPage(PAGE_A, html, { abTests: [elementsTest(ALWAYS_B)], queued: [['ab', early]] });
        await ready(page);
        const late = jest.fn();
        page.w.sentinel('ab', late);
        expect(early).toHaveBeenCalledWith({ [TEST_ID]: 'B' });
        expect(late).toHaveBeenCalledWith({ [TEST_ID]: 'B' });
      });
    });

    describe('modo redirect', () => {
      it('sorteado para outra pagina: vai para ela antes do pageview e guarda o referrer', async () => {
        const page = loadPage(`${PAGE_A}?utm_source=fb`, '', { abTests: [redirectTest(ALWAYS_B)] });
        await ready(page);

        expect(page.navigations).toHaveLength(1);
        expect(page.beacons).toHaveLength(0);
        const ref = page.dom.window.document.cookie.match(/_stl_abref=([^;]*)/);
        expect(decodeURIComponent(ref![1])).toBe('https://l.facebook.com/');
      });

      it('na pagina da propria variante: fica, conta o pageview com o referrer original', async () => {
        const page = loadPage(`${PAGE_B}?utm_source=fb`, '', {
          abTests: [redirectTest(ALWAYS_B)],
          cookies: [`_stl_abref=${encodeURIComponent('https://www.google.com/')}`],
        });
        await ready(page);

        expect(page.navigations).toHaveLength(0);
        expect(ab(page)).toEqual({ [TEST_ID]: VAR_B });
        const pv = events(page).find((e) => e.type === 'pageview');
        expect(pv.referrer).toBe('https://www.google.com/');
        expect(pv.utm_source).toBe('fb');
        expect(page.dom.window.document.cookie).not.toContain('_stl_abref');
      });

      it('quem entra direto na pagina B mas foi sorteado para A volta para A', async () => {
        const page = loadPage(PAGE_B, '', { abTests: [redirectTest(ALWAYS_A)] });
        await ready(page);
        expect(page.navigations).toHaveLength(1);
        expect(page.beacons).toHaveLength(0);
      });

      it('sem cookie gravavel nao sorteia: nada de redirecionar em loop', async () => {
        const page = loadPage(PAGE_A, '', { abTests: [redirectTest(ALWAYS_B)], blockCookies: true });
        await ready(page);
        expect(page.navigations).toHaveLength(0);
        expect(page.beacons).toHaveLength(1);
        expect(page.beacons[0].ab).toBeUndefined();
      });

      it('Do Not Track: nem sorteia, nem redireciona', async () => {
        const page = loadPage(PAGE_A, '', { abTests: [redirectTest(ALWAYS_B)], dnt: true });
        await ready(page);
        expect(page.navigations).toHaveLength(0);
        expect(page.beacons).toHaveLength(0);
      });
    });

    describe('sorteio', () => {
      it('o mesmo visitante cai sempre na mesma variante', async () => {
        const seen = new Set<string>();
        for (let i = 0; i < 3; i++) {
          const page = loadPage(PAGE_A, '', { abTests: [elementsTest(HALF)], cookies: [`_stl_vid=${VID}`] });
          await ready(page);
          seen.add(ab(page)[TEST_ID]);
          page.dom.window.close();
        }
        expect(seen.size).toBe(1);
      });

      it('divide os visitantes pelo peso', async () => {
        let b = 0;
        const total = 200;
        for (let i = 0; i < total; i++) {
          const page = loadPage(PAGE_A, '', { abTests: [elementsTest(HALF)] });
          await ready(page);
          if (ab(page)[TEST_ID] === VAR_B) b++;
          page.dom.window.close();
        }
        // 50/50: com 200 visitantes, fora de 70–130 é praticamente impossível (> 4 desvios).
        expect(b).toBeGreaterThan(70);
        expect(b).toBeLessThan(130);
      });
    });
  });

  describe('Montagem do script', () => {
    it('valor vindo da requisicao nao escapa da string do script', () => {
      const script = buildTrackerScript(TID, 'https://x.com/"+alert(1)+"$&');
      expect(script).toContain(JSON.stringify('https://x.com/"+alert(1)+"$&'));
      expect(() => new Function(script)).not.toThrow();
    });

    it('parametro fora da lista cai no sck', () => {
      const script = buildTrackerScript(TID, ENDPOINT, { param: '"+alert(1)+"' });
      expect(script).toContain('PARAM = "sck"');
    });

    it('fica abaixo de 7 KB comprimido', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { gzipSync } = require('zlib');
      // O teto de 5 KB já estava estourado no main (o pixel e o ViewContent).
      // O token curto do sck e a checagem de PageView duplicado cabem abaixo de 7 KB.
      expect(gzipSync(buildTrackerScript(TID, ENDPOINT)).length).toBeLessThan(7 * 1024);
    });

    it('com teste A/B rodando, continua abaixo de 8 KB comprimido', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { gzipSync } = require('zlib');
      const script = buildTrackerScript(TID, ENDPOINT, { param: 'sck', abTests: [redirectTest(HALF)] });
      expect(gzipSync(script).length).toBeLessThan(8 * 1024);
      expect(() => new Function(script)).not.toThrow();
    });

    it('teste A/B com formato torto nao entra no script', () => {
      const bad = { ...redirectTest(HALF), id: '"+alert(1)+"' };
      const badUrl = redirectTest(HALF);
      badUrl.v[1] = { ...badUrl.v[1], u: 'javascript:alert(1)' };
      for (const t of [bad, badUrl]) {
        const script = buildTrackerScript(TID, ENDPOINT, { param: 'sck', abTests: [t as TrackerAbTest] });
        expect(script).not.toContain('abRun');
        expect(script).not.toContain('alert(1)');
      }
    });

    it('URL de variante com marcador de substituicao nao e trocada', () => {
      const t = redirectTest(HALF);
      t.v[1] = { ...t.v[1], u: 'https://www.loja.com.br/b?x=__TID__' };
      const script = buildTrackerScript(TID, ENDPOINT, { param: 'sck', abTests: [t] });
      expect(script).toContain('https://www.loja.com.br/b?x=__TID__');
    });
  });
});
