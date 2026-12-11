import { QuestionImages } from './QuestionImages.jsx';
import { MathText } from './MathText.jsx';

export function PrintedContent({ blocks, compact = false }) {
  if (!blocks?.length) return null;
  const Container = compact ? 'span' : 'div';
  const Paragraph = compact ? 'span' : 'p';
  return <Container className={compact ? 'printed-content printed-content--compact' : 'printed-content'}>
    {blocks.map((block, index) => {
      if (block.text) return <Paragraph className="printed-paragraph" key={index}><MathText>{block.text}</MathText></Paragraph>;
      const figure = block.figure;
      if (compact) return <img key={figure.url} src={figure.url} className="printed-option-image"
        alt="" style={{ '--printed-width': `${Math.round(figure.width / 2)}px` }}
        width={figure.width} height={figure.height} />;
      return <div key={figure.url} className="printed-content-figure"><QuestionImages question={{
        figures: [figure], prompt: 'Original equation or figure'
      }} /></div>;
    })}
  </Container>;
}
