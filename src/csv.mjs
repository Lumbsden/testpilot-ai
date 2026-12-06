import { escapeCsvCell } from '../shared/csv.mjs';

export function toCsv(cases) {
  const keys = ['id','title','kind','priority','steps','expected','status'];
  const headers = ['ID','Título','Tipo','Prioridad','Pasos','Resultado esperado','Estado'];
  return '\uFEFF' + [headers, ...cases.map(item => keys.map(key => item[key]))].map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
}
