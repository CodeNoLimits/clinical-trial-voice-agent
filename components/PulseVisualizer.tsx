
import React from 'react';

interface PulseVisualizerProps {
  isActive: boolean;
}

export const PulseVisualizer: React.FC<PulseVisualizerProps> = ({ isActive }) => {
  return (
    <div className="flex items-center justify-center space-x-1 h-8">
      {[...Array(5)].map((_, i) => (
        <div
          key={i}
          className={`w-1 bg-blue-500 rounded-full transition-all duration-300 ${
            isActive ? 'animate-pulse' : 'h-1 opacity-20'
          }`}
          style={{
            height: isActive ? `${Math.random() * 100 + 20}%` : '4px',
            animationDelay: `${i * 0.1}s`
          }}
        />
      ))}
    </div>
  );
};
