import { describe, expect, test } from 'claude-code/testing'
import type { NetCall } from '../hooks/netLog'
import { addCalls, EMPTY_LOG, netText } from '../hooks/netLog'
import { maskCallText } from '../hooks/netMask'
import { detailLines } from '../hooks/netView'

const SECRET = 'DUMMYsecret1'
const callOf = (command: string, output = ''): NetCall => {
  const fresh = { kind: 'http', method: 'AZ', place: 'external', where: 'azure.com', name: '', url: '', startedAt: 0, command: netText(command), responseBody: netText(output) } as const
  return addCalls(EMPTY_LOG, [fresh]).log.calls[0] as NetCall
}

describe('secrets of az commands', () => {
  test('are hidden however az spells them', async () => {
    for (const command of [
      `az login --service-principal -u app -p ${SECRET} --tenant t`, `az login --password=${SECRET}`, `az acr login -n r -u u -p ${SECRET}`,
      `AZURE_DEVOPS_EXT_PAT=${SECRET} az repos pr list`, `echo ${SECRET} | az devops login`, `printf '%s' "${SECRET}" | az devops login --org https://dev.azure.com/o`,
      `az keyvault secret set --name n --vault-name v --value ${SECRET}`, `az pipelines variable create --name K --secret true --value ${SECRET}`,
      `az storage blob list --account-key ${SECRET}`, `az storage blob list --sas-token "sv=1&sig=${SECRET}"`, `az sql server create --admin-password '${SECRET}'`,
      `az functionapp keys set --key-value ${SECRET}`, `az webapp config appsettings set --settings A=1 API_KEY=${SECRET}`,
    ]) {
      const masked = maskCallText(callOf(command), command)
      expect(masked).not.toContain(SECRET)
      expect(masked).toContain('az ')
    }
  })

  const opened = (command: string, output: string, isRaw = false): string =>
    detailLines(callOf(command, output), isRaw, 1000, 10).map(row => row.cells.map(cell => cell.text).join('')).join('\n')

  test('the response of a command that prints one is hidden whole, and shows on request', async () => {
    const show = 'az keyvault secret show --name n --vault-name v --query value -o tsv'
    for (const [command, output] of [
      [show, SECRET], [`${show} | cat`, SECRET], [`echo "$(${show})"`, SECRET], [`echo "$(${show})" | tr -d x`, SECRET],
      ['az account get-access-token --query accessToken -o tsv | head -1', SECRET],
      ['az storage account keys list -n a -o tsv', `2026-01-01\tkey1\tFULL\t${SECRET}`],
      ['az acr credential show -n r -o table', `USERNAME    PASSWORD\nr           ${SECRET}`],
      ['az ad sp create-for-rbac -n a --query password -o tsv', SECRET],
      ['az webapp config appsettings list -n a', `[{"name":"DB","value":"${SECRET}"}]`],
      ['az rest --method post --url /subscriptions/s/providers/x/listKeys?api-version=1', `{"value":"${SECRET}"}`],
    ] as const) {
      expect(opened(command, output)).not.toContain(SECRET)
      expect(opened(command, output)).toContain('Press m to show it')
      expect(opened(command, output, true)).toContain(SECRET)
    }
  })

  test('a project, and the answer to a call that only uses a token, stay readable', async () => {
    const list = 'az repos pr list -p MyProject'
    expect(maskCallText(callOf(list), list)).toBe(list)
    const used = 'T=$(az account get-access-token --query accessToken -o tsv)\ncurl -s http://localhost:8100/v1 -H "Authorization: Bearer $T"'
    expect(opened(used, '{"answer":"plain text"}')).toContain('plain text')
    expect(opened('T=$(az account get-access-token -o tsv | tr -d x); curl -s http://localhost:8100/v1', 'plain text')).toContain('plain text')
  })
})
