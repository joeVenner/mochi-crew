import { describe, expect, test } from 'claude-code/testing'
import type { HttpRequest } from '../hooks/netParse'
import { parseCommand, targetOf } from '../hooks/netParse'

const all = (command: string): readonly HttpRequest[] => parseCommand(command).requests
const one = (command: string): HttpRequest => {
  const requests = all(command)
  expect(requests).toHaveLength(1)
  return requests[0] as HttpRequest
}
const seen = (command: string): readonly (readonly [string, string])[] => all(command).map(request => [request.method, request.url] as const)

describe('az', () => {
  const ORG = 'https://dev.azure.com/example'

  test('pull requests: opened, completed and read, with the number and status asked for', async () => {
    expect(seen(`az repos pr create --organization ${ORG} --project "My Project" --repository app --source-branch f --target-branch dev --title "A title" --query pullRequestId -o tsv`))
      .toEqual([['AZ', `${ORG}/repos pr create`]])
    expect(seen('az repos pr update --id 341 --status completed --squash false --query status -o tsv')).toEqual([['AZ', 'https://dev.azure.com/repos pr update 341 completed']])
    expect(seen(`O=${ORG}\naz repos pr show --org $O --id=341`)).toEqual([['AZ', `${ORG}/repos pr show 341`]])
    expect(targetOf(one(`az repos pr list --org ${ORG}`).url)).toEqual({ place: 'external', where: 'dev.azure.com', path: '/example/repos pr list' })
  })

  test('found inside functions, loops and substitutions', async () => {
    expect(seen('mk(){ az repos pr create --title "$1" --query pullRequestId -o tsv; }\nA=$(mk one)')).toEqual([['AZ', 'https://dev.azure.com/repos pr create']])
    expect(seen('for p in 1 2; do\n az repos pr update --id $p --status completed\n s=$(az repos pr show --id $p --query status -o tsv)\ndone')).toEqual([
      ['AZ', 'https://dev.azure.com/repos pr update $p completed'], ['AZ', 'https://dev.azure.com/repos pr show $p'],
    ])
    expect(one('for p in 1 2; do az repos pr show --id $p; done').isLoop).toBe(true)
  })

  test('devops invoke and rest carry their own method, address and body', async () => {
    expect(seen(`az devops invoke --org ${ORG} --area git --resource pullRequestThreads --http-method post --in-file a.json`)).toEqual([['POST', `${ORG}/git/pullRequestThreads`]])
    expect(seen('az devops invoke --area build --resource timeline')).toEqual([['GET', 'https://dev.azure.com/build/timeline']])
    expect(one(`az rest --method patch --url https://management.azure.com/x --body '{"a":1}'`)).toMatchObject({ method: 'PATCH', url: 'https://management.azure.com/x', body: '{"a":1}' })
    expect(seen('az rest -u https://graph.microsoft.com/v1.0/me')).toEqual([['GET', 'https://graph.microsoft.com/v1.0/me']])
  })

  test('global options may stand before the group, and a relative address goes to Azure', async () => {
    expect(seen('az --only-show-errors -o json repos pr update --id 3 --status completed')).toEqual([['AZ', 'https://dev.azure.com/repos pr update 3 completed']])
    expect(seen("az rest --method get --uri '/subscriptions?api-version=1'")).toEqual([['GET', 'https://management.azure.com/subscriptions?api-version=1']])
  })

  test('a local command is told from a longer name that is not', async () => {
    for (const local of ['az account list -o table', 'az logout', 'az bicep build -f a.bicep']) expect(all(local)).toEqual([])
    for (const remote of ['az account list --refresh', 'az account list-locations', 'az cloud-service list -g rg']) expect(all(remote)).toHaveLength(1)
  })

  test('other groups go to Azure, and what stays on this machine is left out', async () => {
    expect(seen('az webapp list -g rg -o table')).toEqual([['AZ', 'https://azure.com/webapp list']])
    for (const local of ['az', 'az --version', 'az version', 'az config get', 'az extension list --query "[].name"', 'az account show', 'az repos pr create --help', 'command -v az', 'echo az repos pr list', 'az devops configure --defaults organization=x']) {
      expect(all(local)).toEqual([])
    }
  })
})

describe('git', () => {
  test('push, fetch, pull and ls-remote name the remote and what is asked of it', async () => {
    expect(seen('git push -q -u origin feature/x 2>&1 | tail -2')).toEqual([['GIT', 'origin/push feature/x']])
    expect(seen('cd /repo && git fetch -q origin && git log --oneline -3')).toEqual([['GIT', 'origin/fetch']])
    expect(seen('git -C /repo -c a.b=c pull --rebase upstream main')).toEqual([['GIT', 'upstream/pull main']])
    expect(seen('git fetch')).toEqual([['GIT', 'origin/fetch']])
    expect(seen('git ls-remote --heads origin feature/x')).toEqual([['GIT', 'origin/ls-remote feature/x']])
    expect(targetOf('origin/push feature/x')).toEqual({ place: 'external', where: 'origin', path: '/push feature/x' })
  })

  test('options that take a value, alone, clustered or attached, are not read as the remote', async () => {
    expect(seen('git push -uo ci.skip origin x')).toEqual([['GIT', 'origin/push x']])
    expect(seen('git pull -Xtheirs upstream main')).toEqual([['GIT', 'upstream/pull main']])
    expect(seen('git push --repo upstream')).toEqual([['GIT', 'upstream/push']])
    expect(targetOf(one('git push --repo=https://github.com/o/r').url).where).toBe('github.com')
    expect(targetOf(one('git clone -u /bin/pack https://github.com/o/r').url).where).toBe('github.com')
    expect(seen('git ls-remote -h origin x')).toEqual([['GIT', 'origin/ls-remote x']])
    expect(all('git ls-remote -h')).toEqual([])
  })

  test('a remote given as an address keeps its host', async () => {
    expect(targetOf(one('git clone --depth 1 -b main https://github.com/o/r.git dir').url)).toEqual({ place: 'external', where: 'github.com', path: '/o/r.git clone' })
    expect(targetOf(one('git clone git@ssh.dev.azure.com:v3/o/p/r').url)).toEqual({ place: 'external', where: 'ssh.dev.azure.com', path: '/v3/o/p/r clone' })
    expect(targetOf(one('git push https://github.com/o/r main').url)).toMatchObject({ where: 'github.com', path: '/o/r push main' })
  })

  test('commands that stay on this machine, and text that only mentions one, are left out', async () => {
    for (const local of ['git status', 'git commit -m "git push later"', 'git log origin/main', 'git remote -v', 'git remote get-url origin', 'git clone ../other', 'git clone /srv/r.git', 'git fetch file:///srv/r', 'git stash push -m x', 'git push --help', 'git ls-remote --get-url', 'echo "git push origin x"', 'git', 'git -C']) {
      expect(all(local)).toEqual([])
    }
  })
})
