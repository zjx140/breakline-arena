// Scope each entry to an already authenticated account and its committed
// revision. Never cache cookies, session checks, seat permissions or writes.
export class ReadCache{
  pages=new Map()
  size=0
  constructor({ttl=120000,bytes=4*1024*1024,count=256}={}){
    this.ttl=ttl
    this.bytes=bytes
    this.count=count
  }
  drop(key){
    const entry=this.pages.get(key)
    if(!entry)return
    this.size-=entry.size
    this.pages.delete(key)
  }
  read(user,page,load){
    const key=JSON.stringify([user.id,user.revision,page])
    const prior=this.pages.get(key)
    if(prior&&prior.until>Date.now()){
      this.pages.delete(key)
      this.pages.set(key,prior)
      return prior.value
    }
    this.drop(key)
    const entry={size:0,until:Date.now()+this.ttl}
    entry.value=Promise.resolve().then(load).then(result=>{
      if(this.pages.get(key)===entry){
        entry.size=Buffer.byteLength(JSON.stringify(result))
        this.size+=entry.size
        if(entry.size>this.bytes)this.drop(key)
        while(this.size>this.bytes)this.drop(this.pages.keys().next().value)
      }
      return result
    }).catch(e=>{
      if(this.pages.get(key)===entry)this.drop(key)
      throw e
    })
    this.pages.set(key,entry)
    while(this.pages.size>this.count)this.drop(this.pages.keys().next().value)
    return entry.value
  }
}
