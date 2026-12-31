(function(root){
  "use strict";
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const own = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  function arrayKey(item,index){
    if(item && typeof item === "object") {
      if(item.id != null) return "id:"+String(item.id);
      if(item.criadoEm != null) return "comment:"+String(item.criadoEm)+":"+String(item.autor||"")+":"+String(item.texto||"");
    }
    return "value:"+JSON.stringify(item)+":"+index;
  }
  function mergeArray(base, local, remote){
    // Lista vazia produzida por ação explícita (limpar) é um replace intencional.
    if(local.length===0 && base.length>0) return [];
    const bm=new Map(base.map((x,i)=>[arrayKey(x,i),x]));
    const lm=new Map(local.map((x,i)=>[arrayKey(x,i),x]));
    const rm=new Map(remote.map((x,i)=>[arrayKey(x,i),x]));
    const ordered=[];
    // Itens introduzidos localmente primeiro, depois os remotos ainda não vistos.
    for(let i=0;i<local.length;i++){const k=arrayKey(local[i],i);if(!ordered.includes(k))ordered.push(k);}
    for(let i=0;i<remote.length;i++){const k=arrayKey(remote[i],i);if(!ordered.includes(k))ordered.push(k);}
    const result=[];
    for(const k of ordered){
      const b=bm.get(k), l=lm.get(k), r=rm.get(k);
      const hasB=bm.has(k), hasL=lm.has(k), hasR=rm.has(k);
      if(hasB && !hasL){ if(hasR && !same(b,r)) result.push(clone(r)); continue; }
      if(hasL && !hasB){ result.push(clone(l)); continue; }
      if(hasL && hasR) result.push(mergeValue(b,l,r));
      else if(hasL && (!hasB || !same(b,l))) result.push(clone(l));
      else if(hasR) result.push(clone(r));
    }
    return result;
  }
  function mergeValue(base,local,remote){
    if(Array.isArray(base)&&Array.isArray(local)&&Array.isArray(remote)) return mergeArray(base,local,remote);
    if(base&&local&&remote&&typeof base==="object"&&typeof local==="object"&&typeof remote==="object"&&!Array.isArray(base)&&!Array.isArray(local)&&!Array.isArray(remote)){
      const out={}, keys=new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)]);
      for(const key of keys){
        const b=own(base,key)?base[key]:undefined,l=own(local,key)?local[key]:undefined,r=own(remote,key)?remote[key]:undefined;
        const hb=own(base,key),hl=own(local,key),hr=own(remote,key);
        if(Array.isArray(b)&&Array.isArray(l)&&Array.isArray(r)){out[key]=mergeArray(b,l,r);continue;}
        if(hb===hl && (!hb||same(b,l))){if(hr)out[key]=clone(r);continue;}
        if(!hl){if(hr && (!hb||!same(b,r))) out[key]=clone(r);continue;}
        if(!hr || (hb&&same(b,r))) {out[key]=clone(l);continue;}
        out[key]=mergeValue(b,l,r);
      }
      return out;
    }
    if(same(local,base)) return clone(remote);
    if(same(remote,base) || same(local,remote)) return clone(local);
    // Edição conflitante do mesmo valor: vence a última transação confirmada.
    return clone(local);
  }
  function mergeAccount(base,local,remote){return mergeValue(base||{},local||{},remote||{});}
  const api={mergeAccount,clone};
  if(typeof module!=="undefined"&&module.exports) module.exports=api;
  root.PlayTubeAccountSync=api;
})(typeof window!=="undefined"?window:globalThis);
