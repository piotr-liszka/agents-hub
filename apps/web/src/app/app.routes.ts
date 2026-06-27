import { Route } from '@angular/router';

export const appRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('@agents-hub/web-dashboard').then((m) => m.DashboardComponent),
  },
  {
    path: 'settings',
    loadComponent: () => import('@agents-hub/web-settings').then((m) => m.SettingsComponent),
  },
  {
    path: 'projects',
    loadComponent: () => import('@agents-hub/web-projects').then((m) => m.ProjectsComponent),
  },
  { path: '**', redirectTo: '' },
];
