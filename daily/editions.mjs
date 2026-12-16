import assert from 'node:assert/strict';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateChess} from './chess.mjs';

const editionFolder=dirname(fileURLToPath(import.meta.url));
const topics=['Nature','Science','Arts','Space','Games','Geography','Food','History','Words','Ocean','Music'];
const format=['0','4','5','6','0,6,8','5','12,14'];
const difficulty=['easy','easy','medium','medium','hard','hard','hard'];
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const text=value=>typeof value==='string' && value.trim().length>0;
const normalize=value=>value.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const squareUnits=[
  ...Array.from({length:4},(_,row)=>Array.from({length:4},(_,col)=>row*4+col)),
  ...Array.from({length:4},(_,col)=>Array.from({length:4},(_,row)=>row*4+col)),
  [0,1,4,5],[2,3,6,7],[8,9,12,13],[10,11,14,15]
];

export function sudokuSolutions(board,limit=2) {
  const grid=board.join('');
  if (!/^([0-4]{16})$/.test(grid)) return [];
  const valid=value=>squareUnits.every(unit=>{
    const fixed=unit.map(index=>value[index]).filter(digit=>digit!=='0');
    return new Set(fixed).size===fixed.length;
  });
  const solutions=[];
  function search(value) {
    if (!valid(value) || solutions.length>=limit) return;
    const blank=value.indexOf('0');
    if (blank<0) {
      solutions.push(value);
      return;
    }
    for (const digit of '1234') search(value.slice(0,blank)+digit+value.slice(blank+1));
  }
  search(grid);
  return solutions;
}

export function loadEditions(folder=editionFolder) {
  const files=readdirSync(folder).filter(name=>datePattern.test(name.replace(/\.json$/,'')) && name.endsWith('.json')).sort();
  const editions={};
  const recent=new Map();
  function use(day,type,value) {
    assert.ok(text(value),day+' has a missing '+type);
    const key=type+':'+normalize(value);
    const last=recent.get(key);
    if (last && Date.parse(day)-Date.parse(last)<30*86400000) throw Error(day+' repeats '+type+' from '+last+': '+value);
    recent.set(key,day);
  }
  for (const name of files) {
    const day=name.slice(0,-5);
    const edition=JSON.parse(readFileSync(join(folder,name),'utf8'));
    assert.equal(new Date(day+'T00:00:00Z').toISOString().slice(0,10),day);
    assert.equal(edition.date,day);
    assert.equal(edition.cards.length,7,day+' needs seven cards');
    edition.cards.forEach(({type,mode,data},slot)=>{
      assert.ok(format[slot].split(',').includes(String(type)),day+' has the wrong format for slot '+(slot+1));
      assert.equal(mode,difficulty[slot]);
      if (type===0) {
        const [question,choices,answer,statement,truth,reason,truthReason]=data;
        assert.ok([question,answer,statement,reason,truthReason].every(text));
        assert.ok(choices.length>=3 && choices.every(text) && new Set(choices.map(normalize)).size===choices.length && choices.includes(answer));
        assert.ok(['True','False'].includes(truth));
        use(day,'quiz question',question);
        use(day,'quiz statement',statement);
      } else if(type===4) {
        assert.ok(data[0].length===3 && text(data[1]));
        for (const clue of data[0]) use(day,'riddle clue',clue);
      } else if(type===5) {
        assert.equal(Object.keys(data).length,topics.length);
        for (const topic of topics) {
          const {question,answer,options,reason}=data[topic];
          assert.ok([question,answer,reason].every(text));
          assert.equal(options.length,4);
          assert.ok(options.every(text) && new Set(options.map(normalize)).size===4);
          const accepted=answer.split('|').map(normalize);
          assert.equal(options.filter(option=>accepted.includes(normalize(option))).length,1);
          use(day,'wager question',question);
        }
      } else if(type===6) {
        assert.equal(data.down.length,2);
        for(const [clue,answer] of [data.across,...data.down]) {
          assert.match(answer,/^[A-Z]{5}$/);
          use(day,'crossword clue',clue);
        }
        assert.equal(data.across[1][1],data.down[0][1][2]);
        assert.equal(data.across[1][3],data.down[1][1][2]);
      } else if(type===8) {
        assert.ok(data.length===4 && data.every(row=>/^[0-4]{4}$/.test(row)));
        assert.equal(sudokuSolutions(data).length,1);
        use(day,'Sudoku grid',data.join(''));
      } else if(type===12) {
        assert.ok(/^[1-9]{3}$/.test(data) && new Set(data).size===3);
        use(day,'Secret Code',data);
      } else if(type===14) {
        validateChess(data);
        use(day,'chess position',data.fen.replaceAll('/','-'));
      }
    });
    editions[day]={cards:edition.cards};
  }
  return editions;
}

const editionBlock=/\/\* DAILY_EDITIONS_START \*\/([\s\S]*?)\/\* DAILY_EDITIONS_END \*\//;

export function embeddedEditions(page) {
  const match=page.match(editionBlock);
  assert.ok(match,'Could not find the daily content block');
  return JSON.parse(match[1]);
}

export function embedEditions(page,editions) {
  for (const [day,content] of Object.entries(embeddedEditions(page))) {
    assert.deepEqual(editions[day],content,day+' was already embedded. Preserve it.');
  }
  const json=JSON.stringify(editions).replaceAll('<','\\u003c').replaceAll('*/','*\\u002f');
  return page.replace(editionBlock,()=> '/* DAILY_EDITIONS_START */ '+json+' /* DAILY_EDITIONS_END */');
}

function verifyCoverage(index,first,last,editions) {
  const embedded=embeddedEditions(readFileSync(index,'utf8'));
  for (const day of [first,last]) {
    assert.match(day ?? '',datePattern);
    assert.equal(new Date(day+'T00:00:00Z').toISOString().slice(0,10),day);
  }
  assert.ok(first<=last,'The first coverage date must precede or equal the last.');
  for (let time=Date.parse(first);time<=Date.parse(last);time+=86400000) {
    const day=new Date(time).toISOString().slice(0,10);
    assert.ok(editions[day],day+' has no validated edition in the workspace.');
    assert.deepEqual(embedded[day],editions[day],day+' is missing or differs in the release.');
  }
  console.log('Verified release coverage from '+first+' through '+last+'.');
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const editions=loadEditions();
  const [index,coverageIndex,first,last]=process.argv.slice(2);
  if (index==='--check-coverage') {
    verifyCoverage(coverageIndex,first,last,editions);
  } else if (index) {
    const page=readFileSync(index,'utf8');
    writeFileSync(index,embedEditions(page,editions));
  }
  console.log('Validated '+Object.keys(editions).length+' dated Daily editions. Latest: '+Object.keys(editions).at(-1));
}
