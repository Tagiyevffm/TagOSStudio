import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProjectSelect } from './ProjectSelect';
import type { Project } from '../lib/api';

const projects: Project[] = [
  {
    id: 'p1', name: 'TagOS Studio', path: 'C:\\dev\\tagos', projectType: 'node',
    packageManager: 'npm', isGitRepo: true, lastOpenedAt: null, createdAt: '2026-01-01T00:00:00Z',
    status: 'active', noteCount: 0,
    metadata: {
      language: 'TypeScript', framework: 'React', version: '1.0.0', description: null,
      buildCommand: 'npm run build', testCommand: 'npm test', runCommand: 'npm run dev',
      scripts: [], markers: ['package.json'], hasTests: true, gitBranch: 'main', gitRemote: null,
      updatedAt: '2026-01-01T00:00:00Z',
    },
  },
];

describe('ProjectSelect', () => {
  it('renders projects and emits the selected id', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ProjectSelect projects={projects} value="p1" onChange={onChange} />);
    const select = screen.getByLabelText('Select project');
    expect(select).toHaveValue('p1');
    expect(screen.getByRole('option', { name: 'TagOS Studio' })).toBeInTheDocument();
    onChange.mockClear();
    rerender(<ProjectSelect projects={projects} value="p1" onChange={onChange} allowNone />);
    fireEvent.change(select, { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith('');
    expect(screen.getByRole('option', { name: 'No project context' })).toBeInTheDocument();
  });
});
