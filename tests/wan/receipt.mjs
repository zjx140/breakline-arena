// Registration evidence only. Neither the password nor the session cookie
// is written to a file, passed to Docker or printed in test output.
import {createHash} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

export const hash=value=>createHash('sha256').update(value).digest('hex')
export const loginFor=(run,index)=>'qa'+hash('breakline-qa/'+run+'/'+index).slice(0,22)

export async function recordRegistration(response,origin,login,nickname,path){
  assert.equal(response.url(),origin+'/api/register')
  assert.equal(response.status(),200)
  const {user}=await response.json()
  assert.ok(user?.username===login&&user.nickname===nickname&&Number.isSafeInteger(user.created))
  assert.match(user.id,/^[a-f0-9]{32}$/)
  const headers=await response.headersArray()
  const cookie=headers.find(h=>h.name.toLowerCase()==='set-cookie'&&/^(__Host-breakline|breakline-local)=/.test(h.value))
  const secret=cookie?.value.split(';')[0].split('=')[1]
  assert.ok(/^[a-f0-9]{64}$/.test(secret),'No registration session')
  writeFileSync(path,JSON.stringify({id:user.id,created:user.created,session:hash(secret)}),
    {flag:'wx',mode:0o600,flush:true})
}

// Subscribe before pressing Submit, including when the UI assertion fails.
export async function submitRegistration(page,origin,login,nickname,path){
  await Promise.all([
    page.waitForResponse(r=>r.url()===origin+'/api/register'&&r.request().method()==='POST')
      .then(reply=>recordRegistration(reply,origin,login,nickname,path)),
    page.click('#account-form button[type=submit]')
  ])
}
