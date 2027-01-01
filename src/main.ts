import * as core from '@actions/core'
import * as github from '@actions/github'
import {inspect} from 'util'

/* eslint-disable  @typescript-eslint/no-explicit-any */
function hasErrorStatus(error: any): error is {status: number} {
  return typeof error.status === 'number'
}

// Octokit gives no message when it can't connect to any of a host's addresses.
// The reason for each address is in the AggregateError that caused the failure.
function isBlankConnectionError(
  error: any
): error is {request: {url: string}; cause?: any} {
  return error?.message === '' && !!error.request && !error.response
}

function getErrorMessage(error: unknown): string {
  if (isBlankConnectionError(error)) {
    const reasons = error.cause?.cause?.errors?.map(e => e.message).join(', ')
    const message = `Failed to connect to ${error.request.url}`
    return reasons ? `${message}: ${reasons}` : message
  }
  if (error instanceof Error) return error.message
  return String(error)
}

async function run(): Promise<void> {
  try {
    const inputs = {
      token: core.getInput('token'),
      repository: core.getInput('repository'),
      eventType: core.getInput('event-type'),
      clientPayload: core.getInput('client-payload')
    }
    core.debug(`Inputs: ${inspect(inputs)}`)

    const [owner, repo] = inputs.repository.split('/')

    const octokit = github.getOctokit(inputs.token)
    // If a proxy keeps hanging up, undici 6 reconnects without stopping, even
    // if the request is aborted. Only ending the process stops it. undici gives
    // up by itself on a connection that goes quiet for 5 minutes, so wait for
    // longer.
    octokit.hook.wrap('request', async (request, options) => {
      const timer = setTimeout(
        () => {
          core.setFailed(
            "No reply from the GitHub API in 10 minutes. If the runner uses a proxy, check its address, and that it isn't closing connections."
          )
          process.exit()
        },
        10 * 60 * 1000
      )
      try {
        return await request(options)
      } finally {
        clearTimeout(timer)
      }
    })

    await octokit.rest.repos.createDispatchEvent({
      owner: owner,
      repo: repo,
      event_type: inputs.eventType,
      client_payload: JSON.parse(inputs.clientPayload)
    })
  } catch (error) {
    core.debug(inspect(error))
    if (hasErrorStatus(error) && error.status == 404) {
      core.setFailed(
        'Repository not found, OR token has insufficient permissions.'
      )
    } else {
      core.setFailed(getErrorMessage(error))
    }
  }
}

run()
