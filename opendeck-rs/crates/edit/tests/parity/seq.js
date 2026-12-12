// Chuỗi thao tác đối chiếu với tests/seq_parity.rs: SRC=<src Electron> node seq.js <bản sao bộ slide> cfg|json
const fs=require('fs'),path=require('path');
const SRC = process.env.SRC || path.resolve(__dirname, '../../../../../src');
const {loadDeck}=require(SRC+'/lib/deck');const {DeckEditor}=require(SRC+'/lib/deckedit');
const [dir, kind] = process.argv.slice(2);
let deck=loadDeck(dir);const ed=new DeckEditor({deck:()=>deck,reload:()=>{deck=loadDeck(dir)},componentsFile:dir+'.c.json'});
const log=[];
const L=x=>log.push(JSON.stringify(x));
L(ed.slides('duplicate',{i:1}));
L(ed.slides('meta',{i:0,title:'Bìa mới',notes:'ghi chú',transition:'zoom',transitionDuration:0.8}));
L(ed.slides('move',{from:3,to:0}));
L(ed.slides('add',{after:2}));
L(ed.slides('delete',{i:4}));
if (kind==='cfg') { L(ed.setDeck('footer','Chân trang')); L(ed.setDeck('subtitle',null)); L(ed.setDeck('title','Tiêu "đề" mới')); }
const f=deck.slides[1].file;
L(ed.ops(f,[{op:'class',id:1,add:['x']},{op:'duplicate',id:2}]));
L(ed.ops(f,[{op:'style',id:2,set:{color:'red',top:'10px'}}]));
const sug=ed.shared(f,'suggest').list; L(sug);
if (sug[0]) L(ed.shared(f,'link',{sig:sug[0].sig,key:'Nền lưới'}));
const g=deck.slides[2].file; const st=require(SRC+'/lib/htmledit').index(fs.readFileSync(path.join(dir,g),'utf8')).list.findIndex(e=>(e.attrs.find(a=>a.name==='class')||{value:''}).value.split(/\s+/).includes('stage'));
L(ed.insertComponent(g, st<0?0:st, 'card', 100, 200));
L(ed.undo(f));
L(ed.canUndo(f));
fs.writeFileSync(dir+'.log', log.join('\n')+'\n');
