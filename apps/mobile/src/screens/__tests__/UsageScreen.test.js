/**
 * UsageScreen: stat cards, both charts, insights, the credit rate card and
 * resilience to partial / malformed responses. `api` is mocked.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import UsageScreen from '../UsageScreen';
import api from '../../api';

jest.mock('../../api', () => ({ __esModule: true, default: { get: jest.fn() } }));

const nav = () => ({ navigate: jest.fn(), toggleDrawer: jest.fn() });
const summary = {
  credits_used_today: 12.7, credits_used_week: 80, credits_used_month: 1234.5, credits_used_lifetime: 5000,
  requests_today: 3, requests_week: 20, requests_month: 90, requests_lifetime: 4321,
  avg_credits_per_request: 1.16, most_used_provider: 'iema', most_used_model: 'kb',
};
const timeline = { items: [
  { date: '2026-03-01', credits: 10, requests: 2 },
  { date: '2026-03-02', credits: 30, requests: 5 },
] };
const pricing = {
  credits_per_usd: 100,
  services: [
    { service_key: 'chat', category: 'chat', description: 'Chat message', credit_cost: 1 },
    { service_key: 'counseling_career', category: 'counseling', description: 'Career counseling', credit_cost: 3 },
    { service_key: 'free_thing', category: 'chat', description: 'Free thing', credit_cost: 0 },
  ],
};

function mockApi({ s = { data: summary }, t = { data: timeline }, p = { data: pricing } } = {}) {
  api.get.mockImplementation((path) => {
    const pick = path === '/usage/summary' ? s : path.startsWith('/usage/timeline') ? t : p;
    return pick instanceof Error || pick?.response ? Promise.reject(pick) : Promise.resolve(pick);
  });
}

describe('UsageScreen', () => {
  beforeEach(() => Object.values(api).forEach((fn) => fn.mockReset()));

  it('renders stats, both charts, insights and total requests', async () => {
    mockApi();
    render(<UsageScreen navigation={nav()} />);

    await waitFor(() => expect(screen.getByText('1,234')).toBeTruthy());
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('Credits over time')).toBeTruthy();
    expect(screen.getByText('Requests per day')).toBeTruthy();
    expect(screen.getByText('Total 40 · peak 30')).toBeTruthy();
    expect(screen.getByText('Total 7 · peak 5')).toBeTruthy();
    expect(screen.getByText('Total requests')).toBeTruthy();
    expect(screen.getByText('4,321')).toBeTruthy();
  });

  it('lists paid service rates by category and links to recharge', async () => {
    mockApi();
    const navigation = nav();
    render(<UsageScreen navigation={navigation} />);

    await waitFor(() => expect(screen.getByText('What credits cost')).toBeTruthy());
    expect(screen.getByText('Career counseling')).toBeTruthy();
    expect(screen.queryByText('Free thing')).toBeNull();
    expect(screen.getByText('100 credits per $1 ·')).toBeTruthy();

    fireEvent.press(screen.getByTestId('usage-recharge'));
    expect(navigation.navigate).toHaveBeenCalledWith('Billing');
  });

  it('refetches the timeline when the period changes', async () => {
    mockApi();
    render(<UsageScreen navigation={nav()} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/usage/timeline?period=30d'));

    fireEvent.press(screen.getByTestId('usage-period-7d'));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/usage/timeline?period=7d'));
  });

  it('survives malformed payloads and a missing pricing response', async () => {
    mockApi({ s: { data: null }, t: { data: { items: [null, { date: null, credits: 'x' }] } }, p: new Error('offline') });
    render(<UsageScreen navigation={nav()} />);

    await waitFor(() => expect(screen.getByText('Credits over time')).toBeTruthy());
    expect(screen.queryByText('What credits cost')).toBeNull();
    expect(screen.getAllByText('0 reqs').length).toBe(4);
  });

  it('keeps the summary and shows an error when only the timeline fails', async () => {
    mockApi({ t: { response: { status: 500, data: { detail: [{ msg: 'timeline broke' }] } } } });
    render(<UsageScreen navigation={nav()} />);

    await waitFor(() => expect(screen.getByTestId('usage-error').props.children).toBe('timeline broke'));
    expect(screen.getByText('1,234')).toBeTruthy();
    expect(screen.getAllByText('No usage yet in this period').length).toBe(2);
  });
});
