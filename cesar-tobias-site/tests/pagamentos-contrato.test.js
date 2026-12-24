// Roda com: node tests/pagamentos-contrato.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const js = fs.readFileSync(path.join(__dirname, '..', 'painel-app.js'), 'utf8');
const bloco = js.slice(js.indexOf('// PAGAMENTOS-CONTRATO:inicio'), js.indexOf('// PAGAMENTOS-CONTRATO:fim'));
const { quando, html } = new Function('esc', 'fmtDataCurta', 'fmtMoeda', bloco + '; return { quando: quandoPagouParcela, html: pagamentosContratoHtml };')(
  (t) => String(t).replace(/</g, '&lt;'), (d) => d.split('T')[0].split('-').reverse().join('/'), (v) => Number(v).toFixed(2));
const p = (o) => ({ contrato_id: 1, numero_parcela: 1, total_parcelas: 2, valor_parcela: 100, valor_pago: 100, status: 'Paga', data_vencimento: '2026-10-01', data_pagamento: '2026-10-03', ...o });
assert.strictEqual(quando(p({})), 'em 03/10/2026');
assert.strictEqual(quando(p({ data_pagamento: null })), 'data não registrada');
assert.strictEqual(quando(p({ valor_pago: 0, status: 'Aberta', data_pagamento: null })), '');
const c = { id: 1, entrada_recebida: 0 };
const h = html(c, [p({ numero_parcela: 2, data_pagamento: '2026-11-04' }), p({}), p({ contrato_id: 2, data_pagamento: '2020-01-01' })]);
assert(h.indexOf('Paga em 03/10/2026') < h.indexOf('Paga em 04/11/2026') && !h.includes('2020'), 'ordem e so o contrato pedido');
assert(html(c, [p({ valor_pago: 40, status: 'Vencida' })]).includes('Vencida, R$ 40.00 já pago, último pagamento em 03/10/2026'));
assert(html(c, [p({ data_pagamento: null })]).includes('Paga, data não registrada'));
assert(html({ id: 1, entrada_recebida: 50 }, []).includes('Entrada'));
assert(html(c, []).includes('não tem parcelas'));
console.log('todos passaram');
