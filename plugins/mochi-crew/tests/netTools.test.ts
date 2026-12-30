import { describe, expect, test } from 'claude-code/testing'
import type { HttpRequest } from '../hooks/netParse'
import { parseCommand } from '../hooks/netParse'
import type { NetCall } from '../hooks/netLog'
import { EMPTY_LOG, addCalls, netText } from '../hooks/netLog'
import { maskCallText, printsSecret } from '../hooks/netMask'
import { detailLines, netListRows } from '../hooks/netView'

const all = (command: string): readonly HttpRequest[] => parseCommand(command).requests
const one = (command: string): HttpRequest => {
  const requests = all(command)
  expect(requests).toHaveLength(1)
  return requests[0] as HttpRequest
}
const row = (command: string): readonly [string, string | undefined, string | undefined] => {
  const { method, service, label } = one(command)
  return [method, service?.name, label]
}
const callFor = (command: string): NetCall =>
  addCalls(EMPTY_LOG, [{ kind: 'http', method: 'X', place: 'external', where: 'x', name: 'x', url: one(command).url, startedAt: 0, command: netText(command) }]).log.calls[0] as NetCall

describe('tools with a service of their own', () => {
  test('package managers name their registry and what is asked', async () => {
    expect(row('npm install zod')).toEqual(['NPM', 'npm registry', 'install zod'])
    expect(row('cd app && npm --prefix web ci 2>&1 | tail -3')).toEqual(['NPM', 'npm registry', 'ci'])
    expect(row('yarn')).toEqual(['YARN', 'npm registry', 'yarn'])
    expect(row('bun install')).toEqual(['BUN', 'npm registry', 'install'])
    expect(row('npx create-vite app')).toEqual(['NPX', 'npm registry', 'create-vite app'])
    expect(row('python3 -m pip install -r requirements.txt')).toEqual(['PIP', 'PyPI', 'install'])
    expect(row('uv pip install httpx')).toEqual(['UV', 'PyPI', 'pip install httpx'])
    expect(row('cargo add serde')).toEqual(['CARGO', 'crates.io', 'add serde'])
    expect(row('brew install jq')).toEqual(['BREW', 'Homebrew', 'install jq'])
  })

  test('a command that may stay on this machine is not claimed', async () => {
    for (const local of [
      'npm test', 'npm run build', 'npx eslint .', 'npm install --offline', 'yarn --version', 'npm install --help', 'pip list', 'pip install --no-index x', 'cargo build', 'go build ./...', 'go install .',
      'docker ps', 'docker run redis', 'docker compose up -d', 'kubectl config get-contexts', 'kubectl version --client', 'aws configure', 'aws s3 help', 'gcloud config list', 'terraform fmt', 'vercel dev --help', 'vercel --version',
      'wrangler dev', 'wrangler d1 execute db --command "select 1"', 'supabase start', 'psql -c "select 1"', 'psql -h /tmp', 'rsync -a ./a:b ./c', 'scp a b', 'nc -l 8080', 'claude --version', 'mongosh --version', 'mongosh --nodb', 'redis-cli --version', 'npm i -h', 'vercel dev', 'nc -U /tmp/sock', 'ssh -G host', 'echo npm install', 'ssh',
    ]) expect([local, all(local)]).toEqual([local, []])
  })

  test('containers and clusters say which registry or service', async () => {
    expect(row('docker pull redis:7')).toEqual(['DOCKER', 'Docker Hub', 'pull redis:7'])
    expect(row('docker pull ghcr.io/acme/app:1')).toEqual(['DOCKER', 'ghcr.io', 'pull ghcr.io/acme/app:1'])
    expect(row('docker compose -f a.yml pull')).toEqual(['DOCKER', 'image registry', 'compose pull'])
    expect(row('kubectl -n prod get pods')).toEqual(['KUBE', 'kubernetes', 'get pods'])
    expect(one('kubectl get pods').service?.place).toBe('unknown')
    expect(row('aws --profile dev s3 cp a s3://bucket/b')).toEqual(['AWS', 'aws s3', 's3 cp a s3://bucket/b'])
    expect(row('wrangler d1 execute db --remote --command "select 1"')).toEqual(['WRANGLER', 'Cloudflare', 'd1 execute db'])
  })

  test('remote shells and copies name the host, never the user', async () => {
    expect(row('ssh -i key -p 2222 me@build.example.com "ls -la"')).toEqual(['SSH', 'build.example.com:2222', 'ls'])
    expect(row('rsync -az dist/ me@web.example.com:/srv/app')).toEqual(['RSYNC', 'web.example.com', 'to /srv/app'])
    expect(row('scp web.example.com:/var/log/a.log .')).toEqual(['SCP', 'web.example.com', 'from /var/log/a.log'])
    expect(one('ssh 192.168.1.4 uptime').service?.place).toBe('local')
    expect(one('ssh $HOST uptime').service?.place).toBe('unknown')
  })

  test('databases name host and port', async () => {
    expect(row('psql -h db.internal -c "select 1"')).toEqual(['PSQL', 'db.internal:5432', 'select 1'])
    expect(row('psql postgres://me:pw@localhost:5433/app')).toEqual(['PSQL', 'local :5433', 'psql'])
    expect(row('redis-cli ping')).toEqual(['REDIS-CLI', 'local :6379', 'redis-cli'])
    expect(row('mysql -h 10.0.0.2 -P 3307 -e "show tables"')).toEqual(['MYSQL', '10.0.0.2:3307', 'show tables'])
  })
})

describe('their secrets', () => {
  test('passwords and tokens in options and addresses are masked', async () => {
    for (const command of [
      'docker login -u me -p dummy-pass-1 ghcr.io', 'mysql -h db.example.com -pdummy-pass-1 -e "select 1"', 'redis-cli -h cache.example.com -a dummy-pass-1 ping',
      'vercel deploy --token dummy-pass-1', 'fly deploy --access-token=dummy-pass-1', 'psql postgres://me:dummy-pass-1@db.example.com/app', 'PGPASSWORD=dummy-pass-1 psql -h db.example.com',
    ]) expect(maskCallText(callFor(command), command)).not.toContain('dummy-pass-1')
  })

  test('nor does any place a command can hold one reach the list or the open call', async () => {
    const SECRET = 'dummyPass77'
    for (const command of [
      `ssh h.example.com 'mysql -p${SECRET} db -e status'`, `ssh h.example.com 'docker login -u me -p ${SECRET}'`, `ssh h.example.com 'echo ${SECRET} | sudo -S ls'`,
      `psql -h db.example.com -c "ALTER USER bob PASSWORD '${SECRET}'"`, `mongosh --host db.example.com --eval "db.auth('bob','${SECRET}')"`,
      `fly secrets set DATABASE_URL_X=${SECRET}`, `supabase secrets set OPENAI=${SECRET}`, `heroku config:set STRIPE=${SECRET}`,
      `redis-cli -u redis://:${SECRET}@cache.example.com:6379 ping`, `psql postgres://:${SECRET}@db.example.com/x`, `vercel -t ${SECRET} deploy`,
      `aws secretsmanager create-secret --name a --secret-string ${SECRET}`, `aws ssm put-parameter --name p --type SecureString --value ${SECRET}`, `npm publish --otp ${SECRET}`,
      `redis-cli -h r.example.com AUTH ${SECRET}`, `redis-cli -h r.example.com AUTH me ${SECRET}`, `redis-cli -h r.example.com config set requirepass ${SECRET}`,
      `echo ${SECRET} | docker login -u me --password-stdin ghcr.io`, `mysql -h db.example.com -uroot -p"${SECRET}" x`, `sshpass -p ${SECRET} ssh h.example.com ls`,
      `vercel env add DB_PASS production --value ${SECRET}`, `printf '%s' ${SECRET} | vercel env add X production`, `poetry publish -u me -p ${SECRET}`, `poetry config pypi-token.pypi ${SECRET} && poetry publish`,
      `fly deploy -t ${SECRET}`, `glab variable set MY_KEY ${SECRET}`, `netlify env:set MY_VAR ${SECRET}`, `wrangler secret put X <<< ${SECRET}`, `wrangler pages secret put X --value ${SECRET}`,
      `docker login -u me --password-stdin ghcr.io <<< ${SECRET}`, `aws s3 cp f s3://b/k --sse-c-key ${SECRET}`, `npm config set //registry.npmjs.org/:_authToken ${SECRET} && npm publish`, `supabase db push -p ${SECRET}`,
      `curl --pass ${SECRET} https://api.example.com`, `curl -E cert.pem:${SECRET} https://api.example.com`, `curl -U me:${SECRET} -x proxy:80 https://api.example.com`,
      `redis-cli -h r.example.com ACL SETUSER bob on '>${SECRET}'`, `mysql -h db.example.com -e "SET PASSWORD FOR a = PASSWORD('${SECRET}')"`,
      // Not read as calls of their own: their connections still show the command.
      `gh secret set K --body ${SECRET}`, `gh secret set K -b"${SECRET}"`, `gh auth login --with-token <<< ${SECRET}`, `yarn config set npmAuthToken ${SECRET}`, `aws configure set aws_secret_access_key ${SECRET}`,
      `twine upload -u __token__ -p ${SECRET} dist/*`, `cargo login ${SECRET}`, `vault login ${SECRET}`, `sqlcmd -S db -U sa -P ${SECRET}`, `mongodump -h db.example.com -u me -p ${SECRET}`, `smbclient //h/s -U me%${SECRET}`, `lftp -u me,${SECRET} sftp://h`,
      `oc login https://api.example.com -u me -p ${SECRET}`, `openssl s_client -connect h:443 -pass pass:${SECRET}`, `rclone config create r sftp pass ${SECRET}`, `mc alias set s https://m.example.com AKIA ${SECRET}`, `sshpass -p'${SECRET}' ssh h ls`,
      `docker build --build-arg NPM_TOKEN=${SECRET} --push .`, `psql "host=db.example.com password=${SECRET} user=me"`,
      `kubectl create secret generic db --from-literal=password=${SECRET}`, `helm upgrade r c --set auth.password=${SECRET}`, `vercel deploy -e DB_PASS=${SECRET}`,
    ]) {
      const request = all(command)[0]
      const { log } = addCalls(EMPTY_LOG, [{ kind: 'http', method: 'X', place: 'external', where: 'x', name: request?.label ?? '', url: request?.url ?? '', startedAt: 0, command: netText(command) }])
      const drawn = JSON.stringify([netListRows(log, 'all', null, false, 200, 10, 1), detailLines(log.calls[0] as NetCall, false, 200, 1)])
      expect([command, drawn.includes(SECRET)]).toEqual([command, false])
    }
  })

  test('a row keeps the words that say what a command does', async () => {
    const labels = ['npm install -D vite', 'pnpm add -g turbo', 'pip install -U requests', 'brew install --cask zed', 'docker push ghcr.io/a/b', 'kubectl -n a get pods', 'glab mr list'].map(command => all(command)[0]?.label)
    expect(labels).toEqual(['install vite', 'add turbo', 'install requests', 'install zed', 'push ghcr.io/a/b', 'get pods', 'mr list'])
  })

  test('a command that prints a credential hides its output', async () => {
    for (const command of [
      'aws secretsmanager get-secret-value --secret-id app', 'aws --region eu-west-1 ecr get-login-password', 'gcloud auth print-access-token', 'gcloud secrets versions access latest --secret=app',
      'kubectl -n prod get secret app -o yaml', 'npm token create', 'heroku config -a app',
    ]) expect([command, printsSecret(callFor(command))]).toEqual([command, true])
    // Kept in a variable, it is not printed.
    expect(printsSecret(callFor('T=$(gcloud auth print-access-token)'))).toBe(false)
    expect(printsSecret(callFor('kubectl get pods'))).toBe(false)
  })
})
