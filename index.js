import { createWalineWorker } from '@waline/worker';

const app = createWalineWorker();

/* 国家码 → 英文国名：第三方 API 超时时的兜底 */
const COUNTRY_EN = {
  CN:'China', HK:'Hong Kong', MO:'Macau', TW:'Taiwan',
  US:'United States', GB:'United Kingdom', JP:'Japan', KR:'South Korea',
  SG:'Singapore', MY:'Malaysia', TH:'Thailand', VN:'Vietnam',
  AU:'Australia', CA:'Canada', DE:'Germany', FR:'France',
  IT:'Italy', ES:'Spain', RU:'Russia', IN:'India', BR:'Brazil',
  NZ:'New Zealand', NL:'Netherlands', CH:'Switzerland', ID:'Indonesia'
};

function json(obj, status){
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' }
  });
}

function isPrivateIP(ip){
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc|fd|fe80)/i.test(ip);
}

/* 给 @waline/worker 的 createRegionService 当后端：
   入参 ?ip=1.2.3.4&depth=1|3，出参 {"address":"Guangdong"} */
async function handleRegionLookup(request, env){
  if(env.REGION_LOOKUP_TOKEN){
    const expected = 'Bearer ' + env.REGION_LOOKUP_TOKEN;
    if(request.headers.get('authorization') !== expected) return json({ address:'' }, 401);
  }
  const u = new URL(request.url);
  const ip = (u.searchParams.get('ip') || '').trim();
  const depth = Number(u.searchParams.get('depth') || '1');
  if(!ip || isPrivateIP(ip)) return json({ address:'' });

  let region='', city='', country='';
  try{
    const r = await fetch('https://ipwho.is/' + encodeURIComponent(ip), {
      signal: AbortSignal.timeout(1400),
      headers: { Accept:'application/json' }
    });
    if(r.ok){
      const d = await r.json();
      if(d && d.success !== false){
        region  = String(d.region || '');
        city    = String(d.city || '');
        country = String(d.country || '');
      }
    }
  }catch(e){ /* 超时/被挡：走下面兜底 */ }

  if(!region && !city){
    const cc = String(request.headers.get('CF-IPCountry') || (request.cf && request.cf.country) || '').toUpperCase();
    country = COUNTRY_EN[cc] || cc;
    /* cf 对象里的城市/大区仅作最后兜底（自调用时不保证对应原始 IP） */
    if(request.cf && request.cf.region) region = String(request.cf.region);
    if(request.cf && request.cf.city)   city   = String(request.cf.city);
  }

  /* depth=1 普通访客给到省/州；depth=3 管理员多带城市 */
  const parts = depth >= 3 ? [region, city] : [region || city];
  const address = parts.filter(Boolean).join(', ') || country || '';
  return json({ address });
}

export default {
  fetch(request, env, ctx){
    if(typeof env?.JWT_TOKEN !== 'string' || env.JWT_TOKEN.trim().length < 32){
      return new Response('Configure JWT_TOKEN as a Worker secret (at least 32 characters).', {
        status: 503,
        headers: { 'Cache-Control':'no-store' }
      });
    }
    /* 在 Hono app 之前拦掉，避免自调用绕进 Waline 路由形成循环 */
    if(new URL(request.url).pathname === '/region-lookup') return handleRegionLookup(request, env);
    return app.fetch(request, env, ctx);
  },
};
