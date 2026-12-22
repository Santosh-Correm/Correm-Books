import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { RouterProvider } from 'react-router';
import { Toaster } from 'sonner';
import { ThemeProvider, useTheme } from '@/app/providers/theme';
import { createQueryClient } from '@/app/providers/query-client';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createAppRouter } from './router';

function ThemedToaster() {
  const { resolved } = useTheme();
  return <Toaster theme={resolved} position="top-right" closeButton richColors={false} duration={4000} toastOptions={{ className: 'cb-toast font-sans' }} />;
}

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createAppRouter);
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
          <ThemedToaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
