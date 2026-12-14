import { BoardEngine } from './engine.js';
import { XiangqiAI } from './ai.js';

self.onmessage = ({ data }) => {
  const engine = new BoardEngine();
  engine.board = data.board;
  engine.turn = data.turn;
  self.postMessage(new XiangqiAI(data.level).chooseMove(engine));
};
