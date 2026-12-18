import { AfterViewInit, Directive, ElementRef, HostListener, inject, input } from '@angular/core';

// A text area that grows with what is typed, for phones and tablets: their browsers have no handle to drag. It never
// gets smaller than the rows it was given.
@Directive({ selector: 'textarea[appAutoGrow]' })
export class AutoGrow implements AfterViewInit {
  private readonly element = inject<ElementRef<HTMLTextAreaElement>>(ElementRef).nativeElement;

  readonly appAutoGrow = input<boolean | ''>(true);

  ngAfterViewInit() {
    // ngModel writes the value after the view is built
    setTimeout(() => this.fit());
  }

  @HostListener('input')
  protected fit() {
    if (this.appAutoGrow() === false) return;
    const style = this.element.style;
    style.height = 'auto';
    // The border is not part of scrollHeight
    const border = this.element.offsetHeight - this.element.clientHeight;
    style.height = `${this.element.scrollHeight + border}px`;
  }
}
