/** A quiet text link: the small actions under Bee's input and the status line under the orb. */
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

const QUIET = 'rounded-[var(--ui-radius-sm)] px-1 py-0.5 text-[var(--ui-text-muted)] underline-offset-2 hover:text-[var(--ui-text)] hover:underline';

const QuietLink = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function QuietLink({ className, type = 'button', ...rest }, ref) {
    return <button ref={ref} type={type} className={cx(QUIET, TEXT_SM, FOCUS_RING, className)} {...rest} />;
});

export default QuietLink;
