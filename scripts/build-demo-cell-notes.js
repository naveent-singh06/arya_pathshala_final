/* Reproducible, dependency-free one-page original demo notes. */
const fs = require('node:fs');
const path = require('node:path');
const destination = path.join(__dirname, '..', 'public', 'demo', 'cell-notes.pdf');
const esc = s => s.replace(/[\\()]/g, '\\$&');
const lines = [];
const text = (x, y, size, value, bold = false, color = '0.10 0.16 0.24') => {
  lines.push(`BT ${color} rg /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc(value)}) Tj ET`);
};
const rect = (x,y,w,h,color) => lines.push(`${color} rg ${x} ${y} ${w} ${h} re f`);
rect(0,690,595,152,'0.10 0.23 0.43');
text(42,808,11,'ARYA PATHSHALA   |   NEET BIOLOGY - CLASS 11',true,'1 1 1');
rect(42,770,103,21,'0.98 0.75 0.18');
text(49,777,10,'DEMO NOTES',true);
text(42,741,23,'Prokaryotic vs Eukaryotic Cells',true,'1 1 1');
text(42,715,12,'Chapter 8: Cell - The Unit of Life',false,'0.88 0.93 1');
text(42,660,15,'01  Key idea',true);
text(42,636,12,'Prokaryotes lack a membrane-bound nucleus. Eukaryotes have one.');
text(42,617,12,'Both contain a plasma membrane, genetic material and ribosomes.');
rect(42,580,511,26,'0.89 0.93 0.98');
text(52,589,11,'Feature',true); text(234,589,11,'Prokaryotic',true); text(398,589,11,'Eukaryotic',true);
const rows = [
 ['Nucleus','Nucleoid region','Membrane-bound'],
 ['DNA','Usually circular','Usually linear chromosomes'],
 ['Cytosolic ribosomes','70S','80S'],
 ['Membrane-bound organelles','Generally absent','Present'],
 ['Examples','Bacteria, archaea','Plants, animals, fungi']
];
rows.forEach(([a,b,c],i)=>{
 const y=552-i*32; if(i%2===0) rect(42,y-10,511,28,'0.96 0.97 0.99');
 text(52,y,10,a,true);text(234,y,10,b);text(398,y,10,c);
});
text(42,354,15,'02  NEET revision reminders',true);
text(42,329,12,'- No nucleus does not mean no DNA. Bacterial DNA is in the nucleoid.');
text(42,308,12,'- Ribosomes carry out protein synthesis in both cell types.');
text(42,287,12,'- Eukaryotic organelles separate functions into compartments.');
text(42,266,12,'- Viruses are acellular and do not have their own cellular ribosomes.');
rect(42,153,511,79,'0.93 0.96 1');
text(54,211,13,'Quick recall',true);
text(54,190,11,'Which cell structure is present in both bacteria and plant cells?');
text(54,169,11,'Answer: Ribosomes.',true);
rect(42,94,511,1,'0.72 0.77 0.86');
text(42,73,10,'Original demonstration notes. Replace with approved teacher material in Manage Content.');
text(42,53,9,'Arya Pathshala  |  Study Hub',false,'0.30 0.39 0.53');
text(525,53,9,'1 / 1',false,'0.30 0.39 0.53');
const stream=lines.join('\n')+'\n';
const objects=[
 '<< /Type /Catalog /Pages 2 0 R >>',
 '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
 '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
 '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
 '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
 `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`
];
let pdf='%PDF-1.4\n';const offsets=[0];
objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});
const start=Buffer.byteLength(pdf);pdf+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
offsets.slice(1).forEach(o=>{pdf+=`${String(o).padStart(10,'0')} 00000 n \n`;});
pdf+=`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,pdf,'ascii');
