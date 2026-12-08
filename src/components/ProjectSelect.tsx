import type { Project } from '../lib/api';

export function ProjectSelect({
  projects, value, onChange, disabled, allowNone = false, allowAll = false,
}: {
  projects: Project[];
  value: string | null;
  onChange: (id: string) => void;
  disabled?: boolean;
  allowNone?: boolean;
  allowAll?: boolean;
}) {
  return (
    <select
      className="input min-w-[190px] max-w-[280px]"
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
      aria-label="Select project"
    >
      {allowAll && <option value="">All projects</option>}
      {allowNone && <option value="">No project context</option>}
      {!allowAll && !allowNone && projects.length === 0 && <option value="">No projects</option>}
      {projects.map((project) => (
        <option key={project.id} value={project.id}>{project.name}</option>
      ))}
    </select>
  );
}
