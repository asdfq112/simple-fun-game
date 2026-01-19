import { motion } from "framer-motion";

interface MemoryCardProps {
  emoji: string;
  isFlipped: boolean;
  isMatched: boolean;
  onClick: () => void;
  disabled: boolean;
}

const MemoryCard = ({ emoji, isFlipped, isMatched, onClick, disabled }: MemoryCardProps) => {
  return (
    <motion.div
      className="relative w-full aspect-square cursor-pointer perspective-1000"
      onClick={() => !disabled && !isFlipped && !isMatched && onClick()}
      whileHover={!isFlipped && !isMatched ? { scale: 1.05 } : {}}
      whileTap={!isFlipped && !isMatched ? { scale: 0.95 } : {}}
    >
      <motion.div
        className="w-full h-full relative preserve-3d"
        initial={false}
        animate={{ rotateY: isFlipped || isMatched ? 180 : 0 }}
        transition={{ duration: 0.4, ease: "easeInOut" }}
      >
        {/* Card Back */}
        <div className="absolute inset-0 backface-hidden rounded-2xl game-card-back shadow-game flex items-center justify-center">
          <span className="text-3xl sm:text-4xl opacity-50">?</span>
        </div>
        
        {/* Card Front */}
        <div 
          className={`absolute inset-0 backface-hidden rounded-2xl shadow-game flex items-center justify-center rotate-y-180 ${
            isMatched ? 'bg-secondary' : 'bg-card'
          }`}
        >
          <motion.span 
            className="text-4xl sm:text-5xl"
            initial={{ scale: 0 }}
            animate={{ scale: isFlipped || isMatched ? 1 : 0 }}
            transition={{ delay: 0.2, type: "spring", stiffness: 300 }}
          >
            {emoji}
          </motion.span>
        </div>
      </motion.div>
    </motion.div>
  );
};

export default MemoryCard;
