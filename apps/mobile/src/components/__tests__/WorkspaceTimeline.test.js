import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import WorkspaceTimeline, { normalizeSteps } from '../WorkspaceTimeline';
import api from '../../api';

jest.mock('../../api', () => ({
  __esModule: true,
  default: { post: jest.fn() },
}));

const step = (over) => ({
  id: 's1', index: 1, status: 'done', connector_id: 'github', connector_name: 'GitHub', tool: 'list_issues',
  title: 'GitHub: List issues', args: { repo: 'acme/app' }, args_readable: [{ label: 'Repo', value: 'acme/app' }],
  summary: 'Found 3 open issues', raw: '[{"n":1}]', error: null, friendly_error: null, duration_ms: 1250, retryable: false,
  ...over,
});

describe('WorkspaceTimeline', () => {
  beforeEach(() => api.post.mockReset());

  it('renders nothing without a plan or steps', () => {
    render(<WorkspaceTimeline plan={null} steps={[]} />);
    expect(screen.queryByTestId('workspace-timeline')).toBeNull();
  });

  it('shows the plan, each step with its status, readable args and result summary', () => {
    render(
      <WorkspaceTimeline
        plan={{ text: '', items: ['Look up issues', 'Summarise them'] }}
        steps={[step(), step({ id: 's2', status: 'running', title: 'GitHub: Get issue', summary: null, raw: null, duration_ms: null })]}
        live
      />,
    );
    expect(screen.getByText('Working on it…')).toBeTruthy();
    expect(screen.getByText('1 of 2 steps done')).toBeTruthy();
    expect(screen.getByText('Look up issues')).toBeTruthy();
    expect(screen.getByText('GitHub: List issues')).toBeTruthy();
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.getAllByText('acme/app')).toHaveLength(2); // one per step
    expect(screen.getByText('Found 3 open issues')).toBeTruthy();
    expect(screen.getByText('1.3 s')).toBeTruthy();
  });

  it('collapses and expands the whole run', () => {
    render(<WorkspaceTimeline plan={null} steps={[step()]} />);
    expect(screen.getByText('Workspace run')).toBeTruthy();
    fireEvent.press(screen.getByTestId('workspace-timeline-toggle'));
    expect(screen.queryByText('GitHub: List issues')).toBeNull();
    fireEvent.press(screen.getByTestId('workspace-timeline-toggle'));
    expect(screen.getByText('GitHub: List issues')).toBeTruthy();
  });

  it('keeps raw details hidden until asked for', () => {
    render(<WorkspaceTimeline plan={null} steps={[step()]} />);
    expect(screen.queryByText('[{"n":1}]')).toBeNull();
    fireEvent.press(screen.getByTestId('workspace-step-details'));
    expect(screen.getByText('[{"n":1}]')).toBeTruthy();
    expect(screen.getByText(/github\.list_issues\(/)).toBeTruthy();
  });

  it('retries a failed step in place', async () => {
    api.post.mockResolvedValue({ data: step({ id: 'retry', index: 0, summary: 'Found 5 open issues' }) });
    render(<WorkspaceTimeline plan={null} steps={[step({ status: 'failed', friendly_error: 'GitHub timed out.', retryable: true, summary: null })]} />);
    expect(screen.getByText('GitHub timed out.')).toBeTruthy();

    fireEvent.press(screen.getByTestId('workspace-step-retry'));

    await waitFor(() => expect(screen.getByText('Found 5 open issues')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/mcp/steps/retry', { connector_id: 'github', tool: 'list_issues', args: { repo: 'acme/app' } });
    expect(screen.queryByText('GitHub timed out.')).toBeNull();
  });

  it('shows why a retry failed', async () => {
    api.post.mockRejectedValue({ response: { data: { detail: "GitHub isn't connected or is turned off" } } });
    render(<WorkspaceTimeline plan={null} steps={[step({ status: 'failed', friendly_error: 'Boom', retryable: true })]} />);
    fireEvent.press(screen.getByTestId('workspace-step-retry'));
    await waitFor(() => expect(screen.getByText("GitHub isn't connected or is turned off")).toBeTruthy());
  });

  it('does not offer retry for steps that cannot be retried', () => {
    render(<WorkspaceTimeline plan={null} steps={[step({ status: 'failed', retryable: false, tool: 'connect' })]} />);
    expect(screen.getByText('This step could not be completed.')).toBeTruthy();
    expect(screen.queryByTestId('workspace-step-retry')).toBeNull();
  });

  it('offers an inline Connect action for a connector that is not connected', () => {
    const onConnect = jest.fn();
    render(
      <WorkspaceTimeline
        plan={null}
        steps={[step({ status: 'needs_connect', tool: 'connect', args: {}, args_readable: [], friendly_error: "GitHub isn't connected yet." })]}
        onConnect={onConnect}
      />,
    );
    fireEvent.press(screen.getByText('Connect GitHub'));
    expect(onConnect).toHaveBeenCalledWith('github');
  });

  it('runs a held destructive action after one tap on Confirm', async () => {
    api.post.mockResolvedValue({ data: step({ id: 'retry', summary: 'Deleted the branch' }) });
    render(
      <WorkspaceTimeline
        plan={null}
        steps={[step({ status: 'awaiting_confirm', tool: 'delete_branch', args: { branch: 'old' }, friendly_error: 'This will delete a branch.', summary: null })]}
      />,
    );
    expect(screen.getByText('Needs confirmation')).toBeTruthy();
    fireEvent.press(screen.getByTestId('workspace-step-confirm'));
    await waitFor(() => expect(screen.getByText('Deleted the branch')).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/mcp/steps/retry', { connector_id: 'github', tool: 'delete_branch', args: { branch: 'old' } });
  });

  it('survives malformed plan and step payloads', () => {
    expect(normalizeSteps('nope')).toEqual([]);
    render(
      <WorkspaceTimeline
        plan={{ items: 'not a list' }}
        steps={[null, 'junk', { status: 'weird', args: 'x', args_readable: [null, { label: 'A', value: { nested: true } }], raw: { a: 1 }, duration_ms: 'soon' }]}
      />,
    );
    expect(screen.getByText('weird')).toBeTruthy();
    expect(screen.getByText('0 of 1 step done')).toBeTruthy();
  });
});
