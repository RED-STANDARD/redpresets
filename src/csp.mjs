// One CSP for the meta tag and the _headers file. frame-ancestors only works as a header.
export const CSP = {
  'default-src': "'self'", 'script-src': "'self'", 'style-src': "'self'", 'img-src': "'self' data:", 'font-src': "'self'",
  'connect-src': "'self'", 'form-action': "'none'", 'base-uri': "'self'", 'object-src': "'none'", 'upgrade-insecure-requests': ''
};
const HEADER_ONLY = { 'frame-ancestors': "'none'" };
const str = o => Object.entries(o).map(([k, v]) => v ? `${k} ${v}` : k).join('; ');
export const META_CSP = str(CSP);
export const HEADER_CSP = str({ ...CSP, ...HEADER_ONLY });
export const parseCsp = s => Object.fromEntries(s.split(';').map(x => x.trim()).filter(Boolean).map(x => { const [k, ...v] = x.split(/\s+/); return [k, v.join(' ')]; }));
